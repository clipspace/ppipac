import Foundation

/// Realtime bridge for one open chat.
///
/// Rust calls `ChatListener.onEvent` from a tokio worker thread, never the
/// main thread. The listener only forwards the event; this object hops to
/// the main actor before publishing, so `ChatView` can touch its state
/// safely. `stop()` closes the subscription when the screen goes away.
@MainActor
final class ChatLive: ObservableObject {
    /// Last event from the core. Every event is delivered exactly once.
    @Published private(set) var event: ChatEvent?
    /// Set when the subscription could not start (for example a locked session).
    @Published private(set) var error: String?

    private var subscription: ChatSubscription?
    private var listener: ChatEventListener?

    nonisolated init() {}

    func start(chatId: String, session: PpipacSession) async {
        stop()
        error = nil
        let listener = ChatEventListener { [weak self] event in
            Task { @MainActor [weak self] in
                self?.event = event
            }
        }
        self.listener = listener
        do {
            subscription = try await session.subscribeChat(chatId: chatId, listener: listener)
        } catch {
            self.error = ChatLive.message(for: error)
        }
    }

    func stop() {
        subscription?.close()
        subscription = nil
        listener = nil
        event = nil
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

/// Sendable target for the Rust callback.
///
/// Immutable stored state only: the handler is the sole thing this object
/// carries across the FFI boundary.
final class ChatEventListener: ChatListener {
    private let handler: @Sendable (ChatEvent) -> Void

    init(handler: @escaping @Sendable (ChatEvent) -> Void) {
        self.handler = handler
    }

    func onEvent(event: ChatEvent) {
        handler(event)
    }
}
