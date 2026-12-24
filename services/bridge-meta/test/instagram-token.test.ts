//Co-created by ai DeepSeek V4.1 Flash 1214
import { IgApiClient } from "instagram-private-api";
import { describe, expect, it, vi } from "vitest";

import { numericInstagramToken } from "../src/instagram-user/tokens.js";

const MAX_INT64 = 9_223_372_036_854_775_807n;
const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;

describe("numericInstagramToken", () => {
  it("returns unique decimal integer tokens that fit in a signed 64-bit int", () => {
    const tokens = Array.from({ length: 1_000 }, () => numericInstagramToken());
    for (const token of tokens) {
      expect(token).toMatch(/^[0-9]{19}$/);
      expect(token).not.toMatch(UUID_PATTERN);
      expect(BigInt(token)).toBeGreaterThan(0n);
      expect(BigInt(token)).toBeLessThanOrEqual(MAX_INT64);
    }
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it("stays unique and monotonic when Date.now is frozen", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    try {
      const tokens = Array.from({ length: 200 }, () => numericInstagramToken());
      expect(new Set(tokens).size).toBe(tokens.length);
      for (let index = 1; index < tokens.length; index += 1) {
        expect(BigInt(tokens[index]!)).toBeGreaterThan(BigInt(tokens[index - 1]!));
      }
    } finally {
      now.mockRestore();
    }
  });

  it("overrides the library broadcast UUID with numeric form tokens", async () => {
    const ig = new IgApiClient();
    const forms: Array<Record<string, unknown>> = [];
    ig.request.send = (async (options: { form?: Record<string, unknown> }) => {
      forms.push(options.form ?? {});
      return { status: "ok", body: { status: "ok" } };
    }) as typeof ig.request.send;
    const token = numericInstagramToken();
    await ig.directThread.broadcast({
      threadIds: "t1",
      item: "text",
      form: {
        text: "hello",
        client_context: token,
        mutation_token: token,
        offline_threading_id: token,
      },
    });
    const form = forms[0]!;
    expect(form.client_context).toBe(token);
    expect(form.mutation_token).toBe(token);
    expect(form.offline_threading_id).toBe(token);
    expect(form.client_context).not.toMatch(UUID_PATTERN);
    expect(form.text).toBe("hello");
  });
});
