import { describe, expect, it } from "vitest";

import { trimPersistedRawMetadata } from "./cache-sanitize";

describe("trimPersistedRawMetadata", () => {
  it("trims raw_metadata on nested cached messages without touching other fields", () => {
    const state = {
      queries: [
        {
          queryKey: ["messages", "c1"],
          state: {
            data: {
              pages: [
                {
                  messages: [
                    {
                      id: "m1",
                      chat_id: "c1",
                      text: "hi",
                      raw_metadata: { transcript: "hi", huge_payload: "x".repeat(100) },
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
    };
    const cleaned = trimPersistedRawMetadata(state);
    expect(cleaned).toEqual({
      queries: [
        {
          queryKey: ["messages", "c1"],
          state: {
            data: {
              pages: [
                {
                  messages: [
                    {
                      id: "m1",
                      chat_id: "c1",
                      text: "hi",
                      raw_metadata: { transcript: "hi" },
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
    });
    // Input is untouched (plain object copy path).
    expect((state.queries[0]!.state.data.pages[0]!.messages[0]!.raw_metadata as { huge_payload?: string }).huge_payload).toHaveLength(100);
  });

  it("leaves non-message trees alone", () => {
    const state = { chats: [{ id: "c1", title: "Test" }], raw_metadata: null };
    expect(trimPersistedRawMetadata(state)).toBe(state);
  });
});
