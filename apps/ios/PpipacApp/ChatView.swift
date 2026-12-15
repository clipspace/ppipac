import Foundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// One conversation: the message list and a composer that can send text or a
/// file.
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
    @State private var attachment: StagedAttachment?
    @State private var photoItem: PhotosPickerItem?
    @State private var isFilePickerPresented = false
    @State private var sharedFile: SharedFile?
    @State private var mediaFiles: [String: URL] = [:]
    @State private var mediaErrors: [String: String] = [:]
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
                MessageRow(
                    message: message,
                    imageURL: imageURL(for: message),
                    mediaError: mediaErrors[message.id],
                    onOpenMedia: { Task { await openMedia(for: message) } }
                )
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
        .onChange(of: photoItem) { _, _ in
            Task { await stagePhoto() }
        }
        .fileImporter(isPresented: $isFilePickerPresented, allowedContentTypes: [.item]) { result in
            stageFile(result)
        }
        .sheet(item: $sharedFile) { file in
            ShareSheet(url: file.url)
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
            if let attachment {
                AttachmentChip(attachment: attachment) {
                    self.attachment = nil
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                PhotosPicker(selection: $photoItem, matching: .images) {
                    Image(systemName: "photo.on.rectangle")
                        .font(.title3)
                }
                .disabled(isSending)

                Button {
                    isFilePickerPresented = true
                } label: {
                    Image(systemName: "paperclip")
                        .font(.title3)
                }
                .disabled(isSending)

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
        (!trimmedDraft.isEmpty || attachment != nil) && !isSending
    }

    @MainActor
    private func loadMessages() async {
        guard load == .idle else { return }
        load = .loading
        do {
            messages = try await fetchLatest()
            load = .loaded
            prepareMedia()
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
        prepareMedia()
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
            prepareMedia()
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
        if let attachment {
            await upload(attachment, caption: trimmedDraft)
        } else {
            await sendText(trimmedDraft)
        }
    }

    @MainActor
    private func sendText(_ text: String) async {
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
            media: nil,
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
                messages[index].status = "failed"
            }
            sendError = Self.message(for: error)
        }
        isSending = false
    }

    /// Upload one staged file with an optional caption.
    ///
    /// The optimistic row points at the staged file, so the picture is visible
    /// while it uploads; a failure keeps the chip so the send can be retried.
    @MainActor
    private func upload(_ staged: StagedAttachment, caption: String) async {
        guard !isSending else { return }
        isSending = true
        sendError = nil
        draft = ""
        attachment?.state = .sending

        let pendingId = "pending-\(UUID().uuidString)"
        let pending = MessageSummary(
            id: pendingId,
            chatId: chat.id,
            sender: "You",
            text: caption.isEmpty ? nil : caption,
            media: MediaSummary(
                id: pendingId,
                kind: staged.kind.rawValue,
                mimeType: staged.mimeType ?? "application/octet-stream",
                fileName: staged.fileName,
                sizeBytes: 0,
                width: nil,
                height: nil,
                durationMs: nil,
                thumbnailAvailable: false,
                localPath: staged.url.path
            ),
            timestampMillis: Int64(Date().timeIntervalSince1970 * 1000),
            outgoing: true,
            status: "sending"
        )
        messages.append(pending)

        do {
            let stored = try await session.sendMedia(
                chatId: chat.id,
                path: staged.url.path,
                mime: staged.mimeType,
                caption: caption.isEmpty ? nil : caption
            )
            messages.removeAll { $0.id == stored.id }
            if let index = messages.firstIndex(where: { $0.id == pendingId }) {
                messages[index] = stored
            }
            // Keep showing the local copy for the stored row instead of
            // downloading the same bytes back from the server.
            mediaFiles[stored.id] = staged.url
            attachment = nil
        } catch {
            if let index = messages.firstIndex(where: { $0.id == pendingId }) {
                messages[index].status = "failed"
            }
            attachment?.state = .failed(Self.message(for: error))
            sendError = Self.message(for: error)
        }
        isSending = false
    }

    /// Copy a picked photo into the temp directory and stage it.
    @MainActor
    private func stagePhoto() async {
        guard let item = photoItem else { return }
        photoItem = nil
        do {
            guard let data = try await item.loadTransferable(type: Data.self) else {
                sendError = "That photo could not be loaded."
                return
            }
            let type = item.supportedContentTypes.first
            let fileExtension = type?.preferredFilenameExtension ?? "jpg"
            let mime = type?.preferredMIMEType ?? "image/jpeg"
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("staged-\(UUID().uuidString).\(fileExtension)")
            try data.write(to: url, options: .atomic)
            attachment = StagedAttachment(
                url: url,
                fileName: "Photo.\(fileExtension)",
                mimeType: mime,
                kind: .image
            )
        } catch {
            sendError = "Could not load that photo: \(error.localizedDescription)"
        }
    }

    /// Copy an imported document into the temp directory. The Rust core reads
    /// the path later, after the picker's security scope is gone.
    @MainActor
    private func stageFile(_ result: Result<URL, Error>) {
        do {
            let url = try result.get()
            let scoped = url.startAccessingSecurityScopedResource()
            defer {
                if scoped { url.stopAccessingSecurityScopedResource() }
            }
            let destination = FileManager.default.temporaryDirectory
                .appendingPathComponent("staged-\(UUID().uuidString)-\(url.lastPathComponent)")
            try? FileManager.default.removeItem(at: destination)
            try FileManager.default.copyItem(at: url, to: destination)
            let type = UTType(filenameExtension: url.pathExtension)
            attachment = StagedAttachment(
                url: destination,
                fileName: url.lastPathComponent,
                mimeType: type?.preferredMIMEType,
                kind: StagedAttachment.kind(for: type)
            )
        } catch {
            sendError = "Could not open that file: \(error.localizedDescription)"
        }
    }

    /// Kick off downloads for image rows that have no local copy yet.
    @MainActor
    private func prepareMedia() {
        for message in messages {
            guard let media = message.media,
                  mediaFiles[message.id] == nil,
                  mediaErrors[message.id] == nil
            else { continue }
            if let local = media.localPath, FileManager.default.fileExists(atPath: local) {
                mediaFiles[message.id] = URL(fileURLWithPath: local)
                continue
            }
            guard media.isImage else { continue }
            Task { await downloadMedia(for: message) }
        }
    }

    @MainActor
    private func downloadMedia(for message: MessageSummary) async {
        guard let media = message.media else { return }
        let destination = mediaDestination(for: media, messageID: message.id)
        do {
            let path = try await session.downloadMedia(
                messageId: message.id,
                destinationPath: destination.path
            )
            mediaFiles[message.id] = URL(fileURLWithPath: path)
            mediaErrors[message.id] = nil
        } catch {
            mediaErrors[message.id] = Self.message(for: error)
        }
    }

    /// Open a non-image attachment: download it first when needed, then hand
    /// it to the share sheet.
    @MainActor
    private func openMedia(for message: MessageSummary) async {
        guard let media = message.media else { return }
        if let url = mediaFiles[message.id] {
            sharedFile = SharedFile(url: url)
            return
        }
        if let local = media.localPath, FileManager.default.fileExists(atPath: local) {
            sharedFile = SharedFile(url: URL(fileURLWithPath: local))
            return
        }
        let destination = mediaDestination(for: media, messageID: message.id)
        do {
            let path = try await session.downloadMedia(
                messageId: message.id,
                destinationPath: destination.path
            )
            let url = URL(fileURLWithPath: path)
            mediaFiles[message.id] = url
            sharedFile = SharedFile(url: url)
        } catch {
            mediaErrors[message.id] = Self.message(for: error)
        }
    }

    private func imageURL(for message: MessageSummary) -> URL? {
        if let url = mediaFiles[message.id] {
            return url
        }
        if let local = message.media?.localPath, FileManager.default.fileExists(atPath: local) {
            return URL(fileURLWithPath: local)
        }
        return nil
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

/// One row in the conversation. Deliberately plain: sender, media, text, time
/// and a status line only when the core does not say `sent`.
private struct MessageRow: View {
    let message: MessageSummary
    let imageURL: URL?
    let mediaError: String?
    let onOpenMedia: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(message.sender)
                    .font(.caption.weight(.semibold))
                Spacer()
                Text(time)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            if let media = message.media {
                MediaMessageView(
                    media: media,
                    imageURL: imageURL,
                    error: mediaError,
                    onOpen: onOpenMedia
                )
            }
            if let text = message.text, !text.isEmpty {
                Text(text)
                    .foregroundStyle(message.status == "failed" ? .red : .primary)
            } else if message.media == nil {
                Text("(no text)")
            }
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
