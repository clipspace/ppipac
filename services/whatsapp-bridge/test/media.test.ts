import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { HttpServerClient, uploadFileName } from "../src/server-client.js";
import { uploadIncomingMedia, waveformPeaks } from "../src/whatsapp/media.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000050";

interface CapturedRequest {
  authorization: string | undefined;
  body: string;
}

const captured: CapturedRequest[] = [];
let baseUrl = "";

/** Waveform the fake server returns; null simulates the legacy drop. */
let serverWaveform: number[] | null = [1, 2, 3];

/** Next upload response: 201 normally, or an error envelope for a rejection. */
let uploadStatus = 201;
let uploadError: unknown = null;

let server: ReturnType<typeof createServer> | undefined;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      captured.push({
        authorization: request.headers.authorization,
        body,
      });
      response.writeHead(uploadStatus, { "content-type": "application/json" });
      response.end(
        JSON.stringify(
          uploadStatus >= 400
            ? uploadError
            : {
                media: {
                  id: "2f1c0000-0000-4000-8000-000000000060",
                  kind: "audio",
                  mime_type: "audio/ogg",
                  file_name: null,
                  size_bytes: 4,
                  width: null,
                  height: null,
                  duration_ms: 7_000,
                  thumbnail_available: false,
                  view_once: false,
                  ephemeral: false,
                  waveform: serverWaveform,
                  transcription: null,
                  transcription_status: null,
                },
              },
        ),
      );
    });
  });

  await new Promise<void>((resolve, reject) => {
    server?.once("error", reject);
    server?.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server?.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    if (server === undefined) return resolve();
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe("upload file names", () => {
  it("keeps a unicode basename and strips separators and control characters", () => {
    expect(uploadFileName("Příloha.pdf", "application/pdf")).toBe("Příloha.pdf");
    expect(
      uploadFileName("C:\\Users\\alice\\..\\..\\secret\\doc.docx", "application/pdf"),
    ).toBe("doc.docx");
    expect(uploadFileName("../../etc/passwd", "text/plain")).toBe("passwd.txt");
    expect(uploadFileName("bad\u0000name\n.txt", "text/plain")).toBe("badname.txt");
    expect(uploadFileName("..\\..\\", "image/png")).toBe("file.png");
    expect(uploadFileName("photo", "image/jpeg")).toBe("photo.jpg");
    expect(uploadFileName(null, "image/png")).toBe("file.png");
  });
});

describe("voice note waveform", () => {
  it("decodes WhatsApp base64 bytes into 0-100 peaks", () => {
    expect(waveformPeaks(Buffer.from([1, 2, 3]).toString("base64"))).toEqual([
      1, 2, 3,
    ]);
    // Out-of-range bytes are clamped, never rescaled or invented.
    expect(waveformPeaks(Buffer.from([0, 150, 255]).toString("base64"))).toEqual(
      [0, 100, 100],
    );
    expect(waveformPeaks(null)).toBeNull();
    expect(waveformPeaks(undefined)).toBeNull();
    expect(waveformPeaks("")).toBeNull();
    expect(waveformPeaks("   ")).toBeNull();
  });

  it("uploads the waveform as a JSON peak array, as the server parses it", async () => {
    const client = new HttpServerClient({ token: TOKEN });
    const uploaded = await uploadIncomingMedia(client, baseUrl, USER_ID, {
      buffer: Buffer.from([1, 2, 3, 4]),
      info: {
        kind: "audio",
        mimeType: "audio/ogg",
        fileName: null,
        width: null,
        height: null,
        durationMs: 7_000,
        voiceNote: true,
        waveform: Buffer.from([5, 6, 7]).toString("base64"),
      },
      viewOnce: false,
    });

    const request = captured.at(-1);
    expect(request).toBeDefined();
    if (request === undefined) throw new Error("missing upload request");
    expect(request.authorization).toBe(`Bearer ${TOKEN}`);
    // The server does `serde_json::from_str::<Vec<u32>>` on this field: a
    // base64 string would make the upload fail with 400.
    expect(request.body).toContain('name="waveform"');
    expect(request.body).toContain("[5,6,7]");
    expect(request.body).not.toContain("BQYH");
    // A nullable filename must still carry a MIME-derived extension instead
    // of the placeholder `"file"`.
    expect(request.body).toContain('filename="file.ogg"');
    expect(request.body).toContain('name="file_name"');
    expect(request.body).not.toContain('filename="file"');

    // The bridge re-attaches the push-to-talk flag the server does not store.
    expect(uploaded).toMatchObject({
      kind: "audio",
      duration_ms: 7_000,
      voice_note: true,
      waveform: [1, 2, 3],
    });
  });

  it("re-attaches the waveform when the legacy upload route drops it", async () => {
    // The user-level `/internal/users/:userId/media` route parses `waveform`
    // but stores None, so the response carries no peaks. The event still needs
    // them for the voice-note UI.
    serverWaveform = null;
    try {
      const client = new HttpServerClient({ token: TOKEN });
      const uploaded = await uploadIncomingMedia(client, baseUrl, USER_ID, {
        buffer: Buffer.from([1, 2, 3, 4]),
        info: {
          kind: "audio",
          mimeType: "audio/ogg",
          fileName: null,
          width: null,
          height: null,
          durationMs: 7_000,
          voiceNote: true,
          waveform: Buffer.from([5, 6, 7]).toString("base64"),
        },
        viewOnce: false,
      });
      expect(uploaded.waveform).toEqual([5, 6, 7]);
      expect(uploaded.voice_note).toBe(true);
    } finally {
      serverWaveform = [1, 2, 3];
    }
  });

  it("omits the waveform field when WhatsApp sent none", async () => {
    const client = new HttpServerClient({ token: TOKEN });
    await uploadIncomingMedia(client, baseUrl, USER_ID, {
      buffer: Buffer.from([1, 2, 3, 4]),
      info: {
        kind: "audio",
        mimeType: "audio/ogg",
        fileName: null,
        width: null,
        height: null,
        durationMs: 3_000,
        voiceNote: false,
        waveform: null,
      },
      viewOnce: false,
    });

    const request = captured.at(-1);
    if (request === undefined) throw new Error("missing upload request");
    expect(request.body).not.toContain('name="waveform"');
    expect(request.body).toContain('name="voice_note"');
    expect(request.body).toContain("false");
  });

  it("keeps the server's status and reason when an upload is rejected", async () => {
    uploadStatus = 413;
    uploadError = {
      error: { code: "payload_too_large", message: "upload is too large" },
    };
    try {
      const client = new HttpServerClient({ token: TOKEN });
      await expect(
        uploadIncomingMedia(client, baseUrl, USER_ID, {
          buffer: Buffer.from([1, 2, 3, 4]),
          info: {
            kind: "document",
            mimeType: "application/pdf",
            fileName: "big.pdf",
            width: null,
            height: null,
            durationMs: null,
          },
          viewOnce: false,
        }),
      ).rejects.toMatchObject({
        name: "MediaUploadError",
        status: 413,
        reason: "upload is too large",
        sizeBytes: 4,
      });
    } finally {
      uploadStatus = 201;
      uploadError = null;
    }
  });
});
