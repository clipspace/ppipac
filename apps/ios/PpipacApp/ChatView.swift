import Foundation
import SwiftUI

/// One conversation: the message list and a composer.
///
/// All network work goes through the shared Rust core (`PpipacSession`).
/// Swift only keeps the rows, appends optimistically and replaces them with
/// the stored row the core returns, so a failed send never looks delivered.
/// While the screen is open `ChatLive` subscribes to realtime events for this
/// chat, so incoming messages appear without reopening it.
struct ChatView: View {
    let session: PpipacSession
    let chat: ChatSummary

    @StateObject private var live = ChatLive()
    @State private var messages: [MessageSummary] = []
    @State private var draft = ""
    @State private var load = LoadState.idle
    @State private var isSending = false
    @State private var sendError: String?

    private enum LoadState: Equatable {
        case idle
        case loading
        case loaded
        case failed(message: String)
    }

    var body: some View {
        VStack(spacing: 0) {
            List(messages, id: \.id) { message in
                MessageRow(message: message)
            }
            .listStyle(.plain)
            .overlay {
                switch load {
                case .loading where messages.isEmpty:
                    ProgressView()
                case .failed(let message) where messages.isEmpty:
                    ContentUnavailableView(
                        "Could not load messages",
                        systemImage: "exclamationmark.triangle",
                        description: Text(message)
                    )
                case .loaded where messages.isEmpty:
                    ContentUnavailableView(
                        "No messages yet",
                        systemImage: "bubble.left",
                        description: Text("Say hello below.")
                    )
                default:
                    EmptyView()
                }
            }

            Divider()
            composer
        }
        .navigationTitle(chat.title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await loadMessages()
            await live.start(chatId: chat.id, session: session)
        }
        .onDisappear { live.stop() }
        .onReceive(live.$event) { event in
            guard let event else { return }
            Task { @MainActor in apply(event) }
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let liveError = live.error {
                Label(liveError, systemImage: "wifi.exclamationmark")
                    .font(.footnote)
                    .foregroundStyle(.orange)
            }
            if let sendError {
                Label(sendError, systemImage: "exclamationmark.triangle")
                    .font(.footnote)
                    .foregroundStyle(.red)
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Message", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .textFieldStyle(.roundedBorder)
                Button {
                    Task { await send() }
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.title2)
                }
                .disabled(!canSend)
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
    }

    private var trimmedDraft: String {
        draft.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var canSend: Bool {
        !trimmedDraft.isEmpty && !isSending
    }

    @MainActor
    private func loadMessages() async {
        guard load == .idle else { return }
        load = .loading
        do {
            messages = try await fetchLatest()
            load = .loaded
        } catch {
            load = .failed(message: Self.message(for: error))
        }
    }

    /// Re-read the newest page after a socket reconnect: realtime events are
    /// hints, not a log, so anything sent while the socket was down is only
    /// visible through a fresh fetch. Optimistic rows survive the refresh.
    @MainActor
    private func reloadLatest() async {
        guard let page = try? await fetchLatest() else { return }
        let pending = messages.filter { $0.id.hasPrefix("pending-") }
        messages = page + pending
        load = .loaded
    }

    @MainActor
    private func fetchLatest() async throws -> [MessageSummary] {
        let page = try await session.messages(chatId: chat.id, before: nil, limit: 50)
        // The server returns newest first; the list shows oldest at the top
        // so the newest message sits at the bottom, next to the composer.
        return page.sorted(by: Self.chronological)
    }

    private static func chronological(_ lhs: MessageSummary, _ rhs: MessageSummary) -> Bool {
        if lhs.timestampMillis == rhs.timestampMillis {
            return lhs.id < rhs.id
        }
        return lhs.timestampMillis < rhs.timestampMillis
    }

    /// Apply one realtime event to the rows on screen.
    @MainActor
    private func apply(_ event: ChatEvent) {
        switch event {
        case .messageAdded(let message), .messageUpdated(let message):
            upsert(message)
        case .messageDeleted(let messageId):
            messages.removeAll { $0.id == messageId }
        case .chatUpdated:
            // Title and unread badge belong to the inbox, not this screen.
            break
        case .reconnected:
            Task { await reloadLatest() }
        }
    }

    @MainActor
    private func upsert(_ message: MessageSummary) {
        if let index = messages.firstIndex(where: { $0.id == message.id }) {
            messages[index] = message
        } else {
            messages.append(message)
            messages.sort(by: Self.chronological)
        }
    }

    @MainActor
    private func send() async {
        let text = trimmedDraft
        guard !text.isEmpty, !isSending else { return }
        isSending = true
        sendError = nil
        draft = ""

        let pendingId = "pending-\(UUID().uuidString)"
        let pending = MessageSummary(
            id: pendingId,
            chatId: chat.id,
            sender: "You",
            text: text,
            timestampMillis: Int64(Date().timeIntervalSince1970 * 1000),
            outgoing: true,
            status: "sending"
        )
        messages.append(pending)

        do {
            let stored = try await session.sendMessage(chatId: chat.id, text: text)
            // The realtime stream may already have delivered the stored row;
            // keep exactly one copy and drop the optimistic one.
            messages.removeAll { $0.id == stored.id }
            if let index = messages.firstIndex(where: { $0.id == pendingId }) {
                messages[index] = stored
            }
        } catch {
            if let index = messages.firstIndex(where: { $0.id == pendingId }) {
                messages[index] = MessageSummary(
                    id: pendingId,
                    chatId: chat.id,
                    sender: "You",
                    text: text,
                    timestampMillis: pending.timestampMillis,
                    outgoing: true,
                    status: "failed"
                )
            }
            sendError = Self.message(for: error)
        }
        isSending = false
    }

    private static func message(for error: Error) -> String {
        guard let error = error as? PpipacError else {
            return error.localizedDescription
        }
        switch error {
        case .BadCredentials(let message),
             .Network(let message),
             .Locked(let message),
             .Other(let message):
            return message
        }
    }
}

/// One row in the conversation. Deliberately plain: sender, text, time and a
/// status line only when the core does not say `sent`.
private struct MessageRow: View {
    let message: MessageSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(message.sender)
                    .font(.caption.weight(.semibold))
                Spacer()
                Text(time)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            Text(message.text ?? "(no text)")
                .foregroundStyle(message.status == "failed" ? .red : .primary)
            if message.status != "sent" {
                Text(message.status)
                    .font(.caption2)
                    .foregroundStyle(message.status == "failed" ? .red : .secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var time: String {
        let date = Date(timeIntervalSince1970: Double(message.timestampMillis) / 1000)
        return date.formatted(date: .omitted, time: .shortened)
    }
}
