//! UniFFI surface for the ppipac core.
//!
//! This crate is a thin typed wrapper around [`ppipac_desktop_core`]. It exists
//! so the Swift app can call the shared Rust core without reimplementing the
//! vault crypto (Argon2id + XChaCha20-Poly1305) in Swift.
//!
//! The surface is deliberately a pipeline proof: the iOS build calls
//! [`core_version`] and reads [`CoreInfo`] to show that the Swift ↔ Rust link
//! works before the real vault unlock is exposed.

uniffi::setup_scaffolding!("ppipac");

/// Facts about the core the app is linked against.
#[derive(Debug, Clone, uniffi::Record)]
pub struct CoreInfo {
    /// Static name of the shared core, not the bundle identifier.
    pub name: String,
    /// Workspace version of the Rust core.
    pub version: String,
    /// Minimum accepted vault PIN length, enforced by the Rust core.
    pub pin_min_length: u32,
}

impl CoreInfo {
    fn current() -> Self {
        Self {
            name: "ppipac-core".to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
            pin_min_length: u32::try_from(ppipac_desktop_core::vault::PIN_MIN_LENGTH)
                .expect("PIN_MIN_LENGTH fits in u32"),
        }
    }
}

/// Version of the shared Rust core, displayed by the iOS app.
#[uniffi::export]
pub fn core_version() -> String {
    CoreInfo::current().version
}

/// Static facts about the shared Rust core.
#[uniffi::export]
pub fn core_info() -> CoreInfo {
    CoreInfo::current()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_info_matches_the_workspace_version() {
        let info = core_info();
        assert_eq!(info.name, "ppipac-core");
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(info.pin_min_length, 6);
        assert_eq!(core_version(), info.version);
    }
}
