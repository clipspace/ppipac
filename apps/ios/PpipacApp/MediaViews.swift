import Foundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// A file staged in the composer, before the Rust core uploads it.
struct StagedAttachment: Identifiable, Equatable {
    enum Kind: String {
        case image
        case video
        case audio
        case document

        var icon: String {
            switch self {
            case .image: "photo"
            case .video: "video"
            case .audio: "waveform"
            case .document: "doc"
            }
        }
    }

    enum State: Equatable {
        case staged
        case sending
        case failed(String)
    }

    let id = UUID()
    let url: URL
    let fileName: String
    let mimeType: String?
    let kind: Kind
    var state: State = .staged

    static func kind(for type: UTType?) -> Kind {
        guard let type else { return .document }
        if type.conforms(to: .image) { return .image }
        if type.conforms(to: .movie) || type.conforms(to: .video) { return .video }
        if type.conforms(to: .audio) { return .audio }
        return .document
    }
}

/// The staged file shown above the composer: name, upload state and a way to
/// drop it before it is sent.
struct AttachmentChip: View {
    let attachment: StagedAttachment
    let onRemove: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: attachment.kind.icon)
                .font(.title3)
                .frame(width: 32, height: 32)
                .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 2) {
                Text(attachment.fileName)
                    .font(.footnote)
                    .lineLimit(1)
                Text(label)
                    .font(.caption2)
                    .foregroundStyle(tint)
            }
            Spacer()
            if attachment.state == .sending {
                ProgressView()
            }
            Button(action: onRemove) {
                Image(systemName: "xmark.circle.fill")
                    .foregroundStyle(.secondary)
            }
            .disabled(attachment.state == .sending)
        }
        .padding(8)
        .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
    }

    private var label: String {
        switch attachment.state {
        case .staged: "Ready to send"
        case .sending: "Uploading…"
        case .failed(let message): message
        }
    }

    private var tint: Color {
        if case .failed = attachment.state {
            return .red
        }
        return .secondary
    }
}

/// Renders one message's media: images inline, every other kind as a file row
/// that opens the share sheet once the bytes are on disk.
struct MediaMessageView: View {
    let media: MediaSummary
    let imageURL: URL?
    let error: String?
    let onOpen: () -> Void

    var body: some View {
        if media.isImage {
            image
        } else {
            fileRow
        }
    }

    @ViewBuilder
    private var image: some View {
        if let imageURL, let image = UIImage(contentsOfFile: imageURL.path) {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxHeight: 240)
                .clipShape(RoundedRectangle(cornerRadius: 10))
        } else if let error {
            Label(error, systemImage: "exclamationmark.triangle")
                .font(.caption)
                .foregroundStyle(.red)
        } else {
            HStack(spacing: 6) {
                ProgressView()
                Text("Loading image…")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var fileRow: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button(action: onOpen) {
                HStack(spacing: 10) {
                    Image(systemName: media.icon)
                        .font(.title3)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(media.fileName ?? media.kind)
                            .font(.footnote)
                            .lineLimit(1)
                        Text(sizeLabel)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Image(systemName: "square.and.arrow.up")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                .padding(8)
                .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)

            if let error {
                Label(error, systemImage: "exclamationmark.triangle")
                    .font(.caption)
                    .foregroundStyle(.red)
            }
        }
    }

    private var sizeLabel: String {
        ByteCountFormatter.string(fromByteCount: Int64(media.sizeBytes), countStyle: .file)
    }
}

extension MediaSummary {
    /// Images and stickers render inline; everything else is a file row.
    var isImage: Bool {
        kind == "image" || kind == "sticker" || mimeType.hasPrefix("image/")
    }

    var icon: String {
        if kind == "video" || mimeType.hasPrefix("video/") { return "video" }
        if kind == "audio" || mimeType.hasPrefix("audio/") { return "waveform" }
        if mimeType == "application/pdf" { return "doc.richtext" }
        return "doc"
    }
}

/// A stable temp destination for one message's media. The original file name
/// is kept so the share sheet shows something meaningful.
func mediaDestination(for media: MediaSummary, messageID: String) -> URL {
    let name = media.fileName.flatMap { $0.isEmpty ? nil : $0 } ?? "media"
    let safe = name.replacingOccurrences(of: "/", with: "-")
    return FileManager.default.temporaryDirectory
        .appendingPathComponent("ppipac-\(messageID)-\(safe)")
}

/// One file for the share sheet. `URL` is not `Identifiable`, so the sheet
/// gets this small wrapper instead.
struct SharedFile: Identifiable {
    let id = UUID()
    let url: URL
}

/// The system share sheet for a downloaded file.
struct ShareSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
