import { describe, expect, it } from "vitest";

import {
  isPreviewable,
  isUploading,
  ringFraction,
  uploadReducer,
  UPLOAD_START,
  type UploadState,
} from "./upload-preview";

/** Run a list of events from the start state. */
function run(...events: Parameters<typeof uploadReducer>[1][]): UploadState {
  return events.reduce(uploadReducer, UPLOAD_START);
}

describe("upload state machine", () => {
  it("starts uploading at an empty ring", () => {
    expect(UPLOAD_START).toEqual({ phase: "uploading", progress: 0 });
    expect(ringFraction(UPLOAD_START)).toBe(0);
    expect(isUploading(UPLOAD_START)).toBe(true);
  });

  it("moves the ring with percent progress", () => {
    const half = run({ type: "progress", percent: 42 });
    expect(half).toEqual({ phase: "uploading", progress: 0.42 });
    expect(ringFraction(half)).toBeCloseTo(0.42);
  });

  it("clamps progress the server or XHR cannot exceed", () => {
    expect(run({ type: "progress", percent: 150 }).progress).toBe(1);
    expect(run({ type: "progress", percent: -5 }).progress).toBe(0);
    expect(run({ type: "progress", percent: Number.NaN }).progress).toBe(0);
    expect(run({ type: "progress", percent: Number.POSITIVE_INFINITY }).progress).toBe(0);
  });

  it("settles done on a full ring", () => {
    const done = run({ type: "progress", percent: 70 }, { type: "done" });
    expect(done).toEqual({ phase: "done", progress: 1 });
    expect(ringFraction(done)).toBe(1);
    expect(isUploading(done)).toBe(false);
  });

  it("freezes the ring and keeps the reason on failure", () => {
    const failed = run(
      { type: "progress", percent: 30 },
      { type: "failed", error: "network" },
    );
    expect(failed).toEqual({
      phase: "failed",
      progress: 0.3,
      error: "network",
    });
    expect(ringFraction(failed)).toBeCloseTo(0.3);
  });

  it("fails without an error field when no reason was given", () => {
    const failed = run({ type: "failed" });
    expect(failed).toEqual({ phase: "failed", progress: 0 });
    expect("error" in failed).toBe(false);
  });

  it("ignores progress after a terminal state", () => {
    const done = run({ type: "done" });
    expect(uploadReducer(done, { type: "progress", percent: 10 })).toBe(done);
    const failed = run({ type: "failed", error: "x" });
    expect(uploadReducer(failed, { type: "progress", percent: 10 })).toBe(failed);
  });

  it("turns a retry of the same item back into a run", () => {
    // A retry is a fresh `UPLOAD_START`, not an event on the failed state.
    const retried = uploadReducer(
      run({ type: "progress", percent: 30 }, { type: "failed" }),
      { type: "progress", percent: 5 },
    );
    expect(retried.phase).toBe("failed");
    const fresh = uploadReducer(UPLOAD_START, { type: "progress", percent: 5 });
    expect(fresh).toEqual({ phase: "uploading", progress: 0.05 });
  });
});

describe("upload preview helpers", () => {
  it("previews photos only", () => {
    expect(isPreviewable("image/jpeg")).toBe(true);
    expect(isPreviewable("IMAGE/PNG")).toBe(true);
    expect(isPreviewable("video/mp4")).toBe(false);
    expect(isPreviewable("application/pdf")).toBe(false);
    expect(isPreviewable(undefined)).toBe(false);
  });
});
