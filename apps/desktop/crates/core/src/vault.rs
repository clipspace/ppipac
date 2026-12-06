//! Client-side vault: Argon2id key derivation and XChaCha20-Poly1305 key
//! wrapping, byte-for-byte compatible with `apps/web/lib/crypto.ts`.
//!
//! Format:
//! - `KEK = Argon2id(PIN, salt, m_cost, t_cost, p_cost, 32)`
//! - `wrapped_dek_b64 = base64(nonce24 || XChaCha20Poly1305(KEK, nonce, DEK, AAD))`
//! - AAD = `ppipac:v1:vault:<username>`
//! - `verifier_b64 = base64(HMAC-SHA256(DEK, "ppipac:v1:verifier:<username>"))`
//!
//! The PIN is never stored or logged. Key material is held in [`SecretDek`]
//! (zeroized on drop) and local KDF outputs are zeroized before they leave
//! scope.

use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hmac::{Hmac, Mac};
use rand::RngCore;
use sha2::Sha256;
use subtle::ConstantTimeEq;
use thiserror::Error;
use zeroize::Zeroizing;

use crate::models::{Vault, VaultKdf};

pub const PIN_MIN_LENGTH: usize = 6;
pub const DEK_BYTES: usize = 32;
pub const SALT_BYTES: usize = 16;
pub const NONCE_BYTES: usize = 24;
pub const TAG_BYTES: usize = 16;
pub const VERIFIER_BYTES: usize = 32;

pub const DEFAULT_M_COST: u32 = 65_536;
pub const DEFAULT_T_COST: u32 = 3;
pub const DEFAULT_P_COST: u32 = 1;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KdfCost {
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

impl KdfCost {
    #[must_use]
    pub const fn default_cost() -> Self {
        Self {
            m_cost: DEFAULT_M_COST,
            t_cost: DEFAULT_T_COST,
            p_cost: DEFAULT_P_COST,
        }
    }

    /// Cheap parameters for tests and local development. Never used by the UI.
    #[must_use]
    pub const fn testing() -> Self {
        Self {
            m_cost: 64,
            t_cost: 1,
            p_cost: 1,
        }
    }
}

impl Default for KdfCost {
    fn default() -> Self {
        Self::default_cost()
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum VaultError {
    #[error("PIN must be at least {PIN_MIN_LENGTH} characters")]
    PinTooShort,
    #[error("vault is not a supported encrypted vault")]
    InvalidVault,
    #[error("vault is incomplete or not valid base64")]
    MalformedVault,
    #[error("wrong PIN")]
    WrongPin,
    #[error("the unwrapped key does not match the vault verifier")]
    VerifierMismatch,
    #[error("key derivation failed")]
    Kdf,
}

/// A 32-byte data encryption key that wipes itself on drop.
#[derive(Clone, PartialEq, Eq)]
pub struct SecretDek(Zeroizing<[u8; DEK_BYTES]>);

impl SecretDek {
    #[must_use]
    pub fn new(bytes: [u8; DEK_BYTES]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    pub fn from_slice(bytes: &[u8]) -> Result<Self, VaultError> {
        let bytes: [u8; DEK_BYTES] = bytes.try_into().map_err(|_| VaultError::InvalidVault)?;
        Ok(Self::new(bytes))
    }

    #[must_use]
    pub fn generate() -> Self {
        let mut bytes = [0_u8; DEK_BYTES];
        rand::rngs::OsRng.fill_bytes(&mut bytes);
        Self::new(bytes)
    }

    #[must_use]
    pub fn as_bytes(&self) -> &[u8; DEK_BYTES] {
        &self.0
    }

    /// Base64 for the one place the DEK is allowed to leave: `POST /auth/unlock`
    /// over TLS. Callers should avoid retaining the returned string.
    #[must_use]
    pub fn to_base64(&self) -> Zeroizing<String> {
        Zeroizing::new(STANDARD.encode(self.0.as_slice()))
    }
}

impl std::fmt::Debug for SecretDek {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretDek(<redacted>)")
    }
}

#[must_use]
pub fn vault_aad(username: &str) -> String {
    format!("ppipac:v1:vault:{username}")
}

#[must_use]
pub fn verifier_message(username: &str) -> String {
    format!("ppipac:v1:verifier:{username}")
}

/// Derive the 32-byte KEK. The output is zeroized when dropped.
pub fn derive_kek(
    pin: &str,
    salt: &[u8],
    cost: KdfCost,
) -> Result<Zeroizing<[u8; DEK_BYTES]>, VaultError> {
    let params = Params::new(cost.m_cost, cost.t_cost, cost.p_cost, Some(DEK_BYTES))
        .map_err(|_| VaultError::Kdf)?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = Zeroizing::new([0_u8; DEK_BYTES]);
    argon
        .hash_password_into(pin.as_bytes(), salt, out.as_mut())
        .map_err(|_| VaultError::Kdf)?;
    Ok(out)
}

#[must_use]
pub fn compute_verifier(dek: &[u8], username: &str) -> [u8; VERIFIER_BYTES] {
    let mut mac =
        <HmacSha256 as Mac>::new_from_slice(dek).expect("HMAC-SHA256 accepts a 32-byte key");
    mac.update(verifier_message(username).as_bytes());
    mac.finalize().into_bytes().into()
}

#[must_use]
pub fn verify_dek(vault: &Vault, dek: &[u8], username: &str) -> bool {
    let Vault::Encrypted { verifier_b64, .. } = vault else {
        return false;
    };
    let Ok(expected) = STANDARD.decode(verifier_b64) else {
        return false;
    };
    if expected.len() != VERIFIER_BYTES || dek.len() != DEK_BYTES {
        return false;
    }
    compute_verifier(dek, username)
        .ct_eq(expected.as_slice())
        .into()
}

#[derive(Debug, PartialEq, Eq)]
pub struct CreatedVault {
    pub vault: Vault,
    pub dek: SecretDek,
}

/// Create an encrypted vault from a PIN. The PIN is used only to derive the
/// KEK and is never persisted.
pub fn create_vault(username: &str, pin: &str, cost: KdfCost) -> Result<CreatedVault, VaultError> {
    if pin.chars().count() < PIN_MIN_LENGTH {
        return Err(VaultError::PinTooShort);
    }

    let mut salt = [0_u8; SALT_BYTES];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    let dek = SecretDek::generate();
    create_vault_with_material(username, pin, cost, &salt, &dek, random_nonce())
}

fn random_nonce() -> [u8; NONCE_BYTES] {
    let mut nonce = [0_u8; NONCE_BYTES];
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    nonce
}

/// Deterministic constructor used by tests and the cross-format vector.
fn create_vault_with_material(
    username: &str,
    pin: &str,
    cost: KdfCost,
    salt: &[u8; SALT_BYTES],
    dek: &SecretDek,
    nonce: [u8; NONCE_BYTES],
) -> Result<CreatedVault, VaultError> {
    let kek = derive_kek(pin, salt, cost)?;
    let cipher = XChaCha20Poly1305::new_from_slice(kek.as_slice()).map_err(|_| VaultError::Kdf)?;
    let aad = vault_aad(username);
    let ciphertext = cipher
        .encrypt(
            XNonce::from_slice(&nonce),
            Payload {
                msg: dek.as_bytes(),
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| VaultError::Kdf)?;

    let mut wrapped = Vec::with_capacity(NONCE_BYTES + ciphertext.len());
    wrapped.extend_from_slice(&nonce);
    wrapped.extend_from_slice(&ciphertext);

    let verifier = compute_verifier(dek.as_bytes(), username);
    let vault = Vault::Encrypted {
        version: 1,
        kdf: VaultKdf {
            algo: "argon2id".to_owned(),
            kek_source: None,
            salt_b64: STANDARD.encode(salt),
            m_cost: cost.m_cost,
            t_cost: cost.t_cost,
            p_cost: cost.p_cost,
        },
        wrapped_dek_b64: STANDARD.encode(wrapped),
        verifier_b64: STANDARD.encode(verifier),
    };

    Ok(CreatedVault {
        vault,
        dek: dek.clone(),
    })
}

/// Derive the KEK from the PIN using the vault's stored KDF parameters,
/// unwrap the DEK, and check the local verifier.
pub fn unlock_vault(vault: &Vault, pin: &str, username: &str) -> Result<SecretDek, VaultError> {
    let Vault::Encrypted {
        kdf,
        wrapped_dek_b64,
        ..
    } = vault
    else {
        return Err(VaultError::InvalidVault);
    };

    if kdf.algo != "argon2id" {
        return Err(VaultError::InvalidVault);
    }
    if kdf.m_cost < 8 || kdf.t_cost < 1 || kdf.p_cost < 1 {
        return Err(VaultError::InvalidVault);
    }

    let salt = STANDARD
        .decode(&kdf.salt_b64)
        .map_err(|_| VaultError::MalformedVault)?;
    let wrapped = STANDARD
        .decode(wrapped_dek_b64)
        .map_err(|_| VaultError::MalformedVault)?;
    if salt.len() < 8 || wrapped.len() < NONCE_BYTES + DEK_BYTES + TAG_BYTES {
        return Err(VaultError::MalformedVault);
    }

    let cost = KdfCost {
        m_cost: kdf.m_cost,
        t_cost: kdf.t_cost,
        p_cost: kdf.p_cost,
    };
    let kek = derive_kek(pin, &salt, cost)?;

    let (nonce, ciphertext) = wrapped.split_at(NONCE_BYTES);
    let cipher = XChaCha20Poly1305::new_from_slice(kek.as_slice()).map_err(|_| VaultError::Kdf)?;
    let aad = vault_aad(username);
    let plaintext = Zeroizing::new(
        cipher
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: ciphertext,
                    aad: aad.as_bytes(),
                },
            )
            .map_err(|_| VaultError::WrongPin)?,
    );

    if plaintext.len() != DEK_BYTES {
        return Err(VaultError::MalformedVault);
    }
    let dek = SecretDek::from_slice(plaintext.as_slice())?;
    if !verify_dek(vault, dek.as_bytes(), username) {
        return Err(VaultError::VerifierMismatch);
    }
    Ok(dek)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PinStrength {
    pub score: u8,
    pub label: &'static str,
    pub hint: &'static str,
}

/// Deliberately simple guidance: reward length, warn about short numeric PINs.
#[must_use]
pub fn pin_strength(pin: &str) -> PinStrength {
    if pin.chars().count() < PIN_MIN_LENGTH {
        return PinStrength {
            score: 0,
            label: "Too short",
            hint: "Use at least six characters.",
        };
    }

    let digits_only = pin.chars().all(|c| c.is_ascii_digit());
    let words = pin.split_whitespace().count();
    let distinct = {
        let mut chars: Vec<char> = pin.chars().collect();
        chars.sort_unstable();
        chars.dedup();
        chars.len()
    };

    let mut score = 1_u8;
    if digits_only {
        if pin.len() >= 12 {
            score = 3;
        } else if pin.len() >= 8 {
            score = 2;
        }
    } else if words >= 4 && pin.len() >= 16 {
        score = 4;
    } else if (words >= 3 && pin.len() >= 12) || pin.len() >= 16 {
        score = 3;
    } else if pin.len() >= 10 || distinct >= 6 {
        score = 2;
    }

    let (label, hint) = match score {
        1 => (
            "Weak",
            "A short PIN can be guessed offline if someone copies the vault. Use more digits or a passphrase.",
        ),
        2 => (
            "Fair",
            "Better. A longer PIN or a few unrelated words is harder to guess.",
        ),
        3 => ("Strong", "Good length. There is no recovery if you forget it."),
        _ => ("Very strong", "Good length. There is no recovery if you forget it."),
    };

    PinStrength { score, label, hint }
}

#[must_use]
pub fn pin_meets_minimum(pin: &str) -> bool {
    pin.chars().count() >= PIN_MIN_LENGTH
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encrypted_vault() -> CreatedVault {
        create_vault("alice", "correct horse", KdfCost::testing()).expect("vault")
    }

    #[test]
    fn create_unlock_roundtrip() {
        let created = encrypted_vault();
        let dek = unlock_vault(&created.vault, "correct horse", "alice").expect("unlock");
        assert_eq!(dek.as_bytes(), created.dek.as_bytes());
        assert!(created.vault.is_encrypted());
    }

    #[test]
    fn wrong_pin_fails() {
        let created = encrypted_vault();
        assert_eq!(
            unlock_vault(&created.vault, "wrong horse", "alice"),
            Err(VaultError::WrongPin)
        );
    }

    #[test]
    fn wrong_username_fails() {
        let created = encrypted_vault();
        assert!(matches!(
            unlock_vault(&created.vault, "correct horse", "bob"),
            Err(VaultError::WrongPin)
        ));
    }

    #[test]
    fn wrong_username_verifier_mismatch_when_unwrap_succeeds() {
        // AAD binds the wrapped key to the username, so unwrapping with a
        // different name fails before the verifier. Verify that the verifier
        // itself is username-bound as a second line of defence.
        let created = encrypted_vault();
        let dek = unlock_vault(&created.vault, "correct horse", "alice").expect("unlock");
        assert!(verify_dek(&created.vault, dek.as_bytes(), "alice"));
        assert!(!verify_dek(&created.vault, dek.as_bytes(), "bob"));
    }

    #[test]
    fn verifier_is_stable() {
        let created = encrypted_vault();
        let first = compute_verifier(created.dek.as_bytes(), "alice");
        let second = compute_verifier(created.dek.as_bytes(), "alice");
        assert_eq!(first, second);
        assert_eq!(
            STANDARD.encode(first),
            match &created.vault {
                Vault::Encrypted { verifier_b64, .. } => verifier_b64.clone(),
                Vault::Plain { .. } => unreachable!(),
            }
        );
    }

    #[test]
    fn pin_too_short_is_rejected() {
        assert_eq!(
            create_vault("alice", "123", KdfCost::testing()),
            Err(VaultError::PinTooShort)
        );
    }

    #[test]
    fn plain_vault_cannot_be_unlocked() {
        assert_eq!(
            unlock_vault(&Vault::plain(), "anything", "alice"),
            Err(VaultError::InvalidVault)
        );
    }

    #[test]
    fn tampered_wrapped_key_fails() {
        let created = encrypted_vault();
        let Vault::Encrypted {
            version,
            kdf,
            wrapped_dek_b64,
            verifier_b64,
        } = created.vault
        else {
            unreachable!()
        };
        let mut bytes = STANDARD.decode(wrapped_dek_b64).expect("b64");
        let last = bytes.len() - 1;
        bytes[last] ^= 0x01;
        let tampered = Vault::Encrypted {
            version,
            kdf,
            wrapped_dek_b64: STANDARD.encode(bytes),
            verifier_b64,
        };
        assert!(matches!(
            unlock_vault(&tampered, "correct horse", "alice"),
            Err(VaultError::WrongPin)
        ));
    }

    /// Generated with the web implementation (`apps/web/lib/crypto.ts`,
    /// `@noble/hashes` + `@noble/ciphers`) using:
    /// PIN "correct horse battery staple", username "alice",
    /// salt = 16 x 0x07, DEK = 0x01..0x20, nonce = 24 x 0x09,
    /// default KDF m=65536, t=3, p=1.
    #[test]
    fn matches_web_known_vector() {
        let salt = [7_u8; SALT_BYTES];
        let mut dek_bytes = [0_u8; DEK_BYTES];
        for (index, byte) in dek_bytes.iter_mut().enumerate() {
            *byte = u8::try_from(index + 1).expect("fits");
        }
        let dek = SecretDek::new(dek_bytes);
        let created = create_vault_with_material(
            "alice",
            "correct horse battery staple",
            KdfCost::default_cost(),
            &salt,
            &dek,
            [9_u8; NONCE_BYTES],
        )
        .expect("vault");

        let Vault::Encrypted {
            kdf,
            wrapped_dek_b64,
            verifier_b64,
            ..
        } = &created.vault
        else {
            unreachable!()
        };

        assert_eq!(kdf.salt_b64, "BwcHBwcHBwcHBwcHBwcHBw==");
        assert_eq!(verifier_b64, "yjzaN75Ne4NtE3fQAx1KLYGkggb6/3GLmLMIFbd0cU0=");
        assert_eq!(
            wrapped_dek_b64,
            "CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJ+v0rTbTcsVVvLf9LgBMbSR6fzG/dFuIAIssqQjmNM54OPmoGF/FWUUF3GA1pWR5m"
        );

        // And the produced vault must unlock with the same PIN.
        let unlocked =
            unlock_vault(&created.vault, "correct horse battery staple", "alice").expect("unlock");
        assert_eq!(unlocked.as_bytes(), dek.as_bytes());
    }

    #[test]
    fn pin_strength_guidance() {
        assert_eq!(pin_strength("123").score, 0);
        assert_eq!(pin_strength("12345678").score, 2);
        assert_eq!(pin_strength("correct horse battery staple").score, 4);
    }
}
