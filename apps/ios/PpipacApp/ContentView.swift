import Foundation
import SwiftUI

/// First real screen of the native iPhone client.
///
/// The unlock form talks to the shared Rust core through UniFFI
/// (`PpipacSession`). Login, Argon2id, XChaCha20-Poly1305 and the bootstrap
/// request all happen in Rust; Swift only collects the fields, awaits the call
/// and renders the typed result.
struct ContentView: View {
    @State private var serverURL = "https://ppipac.solta.tech"
    @State private var username = ""
    @State private var password = ""
    @State private var pin = ""
    @State private var unlock = UnlockState.idle
    @State private var session: PpipacSession?

    private enum UnlockState: Equatable {
        case idle
        case unlocking
        case unlocked(UnlockedAccount)
        case failed(message: String)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Server") {
                    TextField("Server URL", text: $serverURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }

                Section("Account") {
                    TextField("Username", text: $username)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("Password", text: $password)
                    SecureField("Vault PIN (encrypted vaults)", text: $pin)
                }

                Section {
                    Button {
                        Task {
                            await submitUnlock()
                        }
                    } label: {
                        HStack {
                            Text("Unlock")
                            Spacer()
                            if isUnlocking {
                                ProgressView()
                            }
                        }
                    }
                    .disabled(!canSubmit)

                    if let message = failureMessage {
                        Label(message, systemImage: "exclamationmark.triangle")
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                }

                if let account = unlockedAccount, let session {
                    Section("Signed in as \(account.username)") {
                        if account.chats.isEmpty {
                            Text("No chats yet.")
                                .foregroundStyle(.secondary)
                        }
                        ForEach(account.chats, id: \.id) { chat in
                            NavigationLink {
                                ChatView(session: session, chat: chat)
                            } label: {
                                HStack {
                                    Text(chat.title)
                                    Spacer()
                                    if chat.unread > 0 {
                                        Text("\(chat.unread)")
                                            .font(.caption2.weight(.semibold))
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(Color.accentColor, in: Capsule())
                                            .foregroundStyle(.white)
                                    }
                                }
                            }
                        }
                    }
                }

                Section("Rust core") {
                    // Both values come from the UniFFI bindings of the shared
                    // core, so this row also proves the Swift <-> Rust link.
                    Text("ppipac-core \(coreVersion()) · PIN min \(coreInfo().pinMinLength)")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("ppipac")
        }
    }

    private var trimmedServerURL: String {
        serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var trimmedUsername: String {
        username.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var isUnlocking: Bool {
        unlock == .unlocking
    }

    private var canSubmit: Bool {
        !trimmedServerURL.isEmpty && !trimmedUsername.isEmpty && !password.isEmpty && !isUnlocking
    }

    private var unlockedAccount: UnlockedAccount? {
        if case .unlocked(let account) = unlock {
            return account
        }
        return nil
    }

    private var failureMessage: String? {
        if case .failed(let message) = unlock {
            return message
        }
        return nil
    }

    @MainActor
    private func submitUnlock() async {
        guard canSubmit else { return }
        unlock = .unlocking
        do {
            let session = try PpipacSession(serverUrl: trimmedServerURL)
            let account = try await session.unlock(
                username: trimmedUsername,
                password: password,
                pin: pin.isEmpty ? nil : pin
            )
            self.session = session
            self.pin = ""
            unlock = .unlocked(account)
        } catch let error as PpipacError {
            unlock = .failed(message: Self.message(for: error))
        } catch {
            unlock = .failed(message: error.localizedDescription)
        }
    }

    private static func message(for error: PpipacError) -> String {
        switch error {
        case .BadCredentials(let message),
             .Network(let message),
             .Locked(let message),
             .Other(let message):
            return message
        }
    }
}
