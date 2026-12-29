import { describe, expect, it } from "vitest";

import {
  TaskQueueCancelledError,
  createBoundedTaskQueue,
} from "./media-prefetch-queue";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("createBoundedTaskQueue", () => {
  it("runs at most `limit` tasks at once and drains waiting work in order", async () => {
    const queue = createBoundedTaskQueue(2);
    const gates = [deferred<string>(), deferred<string>(), deferred<string>()];
    const started: number[] = [];
    const runs = gates.map((gate, index) =>
      queue.run(() => {
        started.push(index);
        return gate.promise;
      }),
    );
    await tick();
    expect(started).toEqual([0, 1]);
    expect(queue.active).toBe(2);
    expect(queue.waiting).toBe(1);

    gates[0]!.resolve("a");
    await expect(runs[0]).resolves.toBe("a");
    await tick();
    expect(started).toEqual([0, 1, 2]);
    expect(queue.active).toBe(2);
    expect(queue.waiting).toBe(0);

    gates[1]!.resolve("b");
    gates[2]!.resolve("c");
    await expect(Promise.all(runs)).resolves.toEqual(["a", "b", "c"]);
    expect(queue.active).toBe(0);
  });

  it("cancels a waiting task before it starts", async () => {
    const queue = createBoundedTaskQueue(1);
    const gate = deferred<void>();
    const first = queue.run(() => gate.promise);
    const controller = new AbortController();
    let ranSecond = false;
    const second = queue.run(
      async () => {
        ranSecond = true;
      },
      controller.signal,
    );
    expect(queue.waiting).toBe(1);
    controller.abort();
    await expect(second).rejects.toBeInstanceOf(TaskQueueCancelledError);
    expect(queue.waiting).toBe(0);
    gate.resolve();
    await first;
    await tick();
    expect(ranSecond).toBe(false);
  });

  it("rejects an already-aborted task without running it", async () => {
    const queue = createBoundedTaskQueue(1);
    const controller = new AbortController();
    controller.abort();
    let ran = false;
    await expect(
      queue.run(async () => {
        ran = true;
      }, controller.signal),
    ).rejects.toBeInstanceOf(TaskQueueCancelledError);
    expect(ran).toBe(false);
    expect(queue.active).toBe(0);
  });
});
