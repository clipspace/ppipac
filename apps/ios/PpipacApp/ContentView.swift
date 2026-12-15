import Foundation
import SwiftUI

/// First screen of the native iPhone client.
///
/// This is a scaffold: it checks that the ppipac server answers
/// `GET /api/v1/health` and calls the shared Rust core through UniFFI
/// (`coreVersion()` / `coreInfo()`). The unlock form is a placeholder: the
/// vault cryptography lives in the Rust core, not in Swift.
struct ContentView: View {
    @State private var serverURL = "https://ppipac.solta.tech"
    @State private var username = ""
    @State private var password = ""
    @State private var connection = ConnectionState.idle

    private enum ConnectionState: Equatable {
        case idle
        case checking
        case reachable(version: String)
        case failed(message: String)
    }

    private struct HealthResponse: Decodable {
        let status: String
        let version: String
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

                Section("Unlock") {
                    TextField("Username", text: $username)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("Password", text: $password)
                    Text("Vault unlock is not implemented yet. This build only checks that the server answers.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }

                Section("Connection") {
                    Button("Connect") {
                        Task {
                            await checkHealth()
                        }
                    }
                    .disabled(connection == .checking || healthURL == nil)

                    statusRow

                    // Proves the Swift <-> Rust link: both values come from
                    // the UniFFI bindings of the shared core.
                    Text("Rust core \(coreVersion()) · PIN min \(coreInfo().pinMinLength)")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("ppipac")
        }
    }

    @ViewBuilder
    private var statusRow: some View {
        HStack {
            switch connection {
            case .idle:
                Text("Not connected")
                    .foregroundStyle(.secondary)
            case .checking:
                ProgressView()
                Text("Checking…")
            case .reachable(let version):
                Label("Server ok, version \(version)", systemImage: "checkmark.circle")
                    .foregroundStyle(.green)
            case .failed(let message):
                Label(message, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.red)
            }
        }
        .font(.footnote)
    }

    /// `serverURL` plus the health path, or nil when the input is not an
    /// http(s) URL.
    private var healthURL: URL? {
        let trimmed = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let base = URL(string: trimmed),
              let scheme = base.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else {
            return nil
        }
        return base.appending(path: "api/v1/health")
    }

    @MainActor
    private func checkHealth() async {
        guard let url = healthURL else { return }
        connection = .checking
        do {
            let (data, response) = try await URLSession.shared.data(from: url)
            guard let http = response as? HTTPURLResponse else {
                connection = .failed(message: "Unexpected response")
                return
            }
            guard http.statusCode == 200 else {
                connection = .failed(message: "HTTP \(http.statusCode)")
                return
            }
            let health = try JSONDecoder().decode(HealthResponse.self, from: data)
            guard health.status == "ok" else {
                connection = .failed(message: "Server status: \(health.status)")
                return
            }
            connection = .reachable(version: health.version)
        } catch {
            connection = .failed(message: error.localizedDescription)
        }
    }
}
