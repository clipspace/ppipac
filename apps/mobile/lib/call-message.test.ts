import { describe, expect, it } from "vitest";

import {
  callMessageInfo,
  callMessageLabelKey,
  isCallUnanswered,
  type CallStatus,
} from "./call-message";

function metadata(raw: Record<string, unknown> | null) {
  return { raw_metadata: raw } as Parameters<typeof callMessageInfo>[0];
}

const STATUSES: CallStatus[] = [
  "started",
  "ended",
  "missed",
  "declined",
  "answered",
];

const EXPECTED_LABELS: Record<CallStatus, { voice: string; video: string }> = {
  started: { voice: "call.started", video: "call.videoStarted" },
  ended: { voice: "call.ended", video: "call.videoEnded" },
  missed: { voice: "call.missed", video: "call.videoMissed" },
  declined: { voice: "call.declined", video: "call.videoDeclined" },
  answered: { voice: "call.answered", video: "call.videoAnswered" },
};

describe("callMessageInfo", () => {
  it("parses every status with the video/voice flag", () => {
    for (const status of STATUSES) {
      for (const isVideo of [false, true]) {
        const info = callMessageInfo(
          metadata({
            call_id: "CALL-1",
            status,
            is_video: isVideo,
            is_group: false,
          }),
        );
        expect(info.status, `${status} video=${isVideo}`).toBe(status);
        expect(info.isVideo, `${status} video=${isVideo}`).toBe(isVideo);
        expect(info.callId).toBe("CALL-1");
        expect(info.isGroup).toBe(false);
        expect(info.callerPhoneNumber).toBeNull();
      }
    }
  });

  it("maps every status and video/voice variant to the right label key", () => {
    for (const status of STATUSES) {
      expect(
        callMessageLabelKey(
          callMessageInfo(metadata({ status, is_video: false })),
        ),
        `${status} voice`,
      ).toBe(EXPECTED_LABELS[status].voice);
      expect(
        callMessageLabelKey(
          callMessageInfo(metadata({ status, is_video: true })),
        ),
        `${status} video`,
      ).toBe(EXPECTED_LABELS[status].video);
    }
  });

  it("normalizes status casing and whitespace", () => {
    expect(callMessageInfo(metadata({ status: " Started " })).status).toBe(
      "started",
    );
    expect(callMessageInfo(metadata({ status: "ENDED" })).status).toBe("ended");
  });

  it("falls back to the neutral answered state for missing or unknown status", () => {
    for (const raw of [
      null,
      {},
      { status: null },
      { status: 123 },
      { status: "ringing" },
      { status: "" },
    ]) {
      expect(callMessageInfo(metadata(raw)).status).toBe("answered");
    }
    expect(
      callMessageLabelKey(callMessageInfo(metadata({ status: "weird" }))),
    ).toBe("call.answered");
    expect(
      callMessageLabelKey(
        callMessageInfo(metadata({ status: "weird", is_video: true })),
      ),
    ).toBe("call.videoAnswered");
    expect(callMessageInfo(null)).toEqual({
      callId: null,
      status: "answered",
      isVideo: false,
      isGroup: false,
      callerPhoneNumber: null,
    });
  });

  it("parses boolean flags defensively", () => {
    const truthy: unknown[] = [true, 1, "true", "TRUE", "1", " true "];
    for (const value of truthy) {
      const info = callMessageInfo(metadata({ is_video: value, is_group: value }));
      expect(info.isVideo, String(value)).toBe(true);
      expect(info.isGroup, String(value)).toBe(true);
    }
    const falsy: unknown[] = [
      false,
      0,
      "false",
      "0",
      "",
      null,
      undefined,
      {},
      [],
    ];
    for (const value of falsy) {
      const info = callMessageInfo(metadata({ is_video: value, is_group: value }));
      expect(info.isVideo, String(value)).toBe(false);
      expect(info.isGroup, String(value)).toBe(false);
    }
  });

  it("trims caller metadata and keeps a missing phone null", () => {
    expect(
      callMessageInfo(
        metadata({
          call_id: "  CALL-9 ",
          caller_phone_number: " +15550001111 ",
        }),
      ),
    ).toMatchObject({
      callId: "CALL-9",
      callerPhoneNumber: "+15550001111",
    });
    expect(callMessageInfo(metadata({ caller_phone_number: "   " })))
      .toMatchObject({ callerPhoneNumber: null });
  });

  it("marks only missed and declined calls as unanswered", () => {
    expect(isCallUnanswered(callMessageInfo(metadata({ status: "missed" })))).toBe(true);
    expect(isCallUnanswered(callMessageInfo(metadata({ status: "declined" })))).toBe(true);
    for (const status of ["started", "ended", "answered"] as const) {
      expect(
        isCallUnanswered(callMessageInfo(metadata({ status }))),
        status,
      ).toBe(false);
    }
  });
});
