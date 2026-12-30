import { QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

vi.mock("./settings", () => ({
  kvStore: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));

import { queryClient, restartQueryCache } from "./query";

describe("restartQueryCache", () => {
  it("loads open lists again and forgets the closed ones", async () => {
    let answer = "old";
    const observer = new QueryObserver(queryClient, {
      queryKey: ["restart", "open"],
      queryFn: async () => answer,
    });
    const seen: unknown[] = [];
    const stop = observer.subscribe((result) => seen.push(result.data));
    queryClient.setQueryData(["restart", "closed"], "old");
    await vi.waitFor(() => expect(seen.at(-1)).toBe("old"));

    answer = "new";
    restartQueryCache();
    expect(queryClient.getQueryData(["restart", "closed"])).toBeUndefined();
    await vi.waitFor(() => expect(seen.at(-1)).toBe("new"));
    expect(queryClient.getQueryData(["restart", "open"])).toBe("new");
    stop();
  });
});
