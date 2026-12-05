import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";
import type { EventEnvelope } from "../src/types.js";
import {
  APP_SECRET,
  CHAT_ID,
  FACEBOOK_ACCOUNT_ID,
  PAGE_ID,
  TOKEN,
  USER_ID,
  facebookCredentials,
  startEventCollector,
  testConfig,
  waitFor,
} from "./helpers.js";

let app: ReturnType<typeof buildServer>;
let collector: Awaited<ReturnType<typeof startEventCollector>>;

beforeAll(async () => {
  collector = await startEventCollector();
  app = buildServer(
    testConfig({
      allowedOrigins: [new URL(collector.url).origin],
    }),
  );

  const start = await app.inject({
    method: "POST",
    url: `/accounts/${FACEBOOK_ACCOUNT_ID}/start`,
    headers: { "x-bridge-token": TOKEN },
    payload: {
      source: "facebook",
      user_id: USER_ID,
      event_url: collector.url,
      internal_base_url: collector.url,
      credentials: facebookCredentials(),
    },
  });
  expect(start.statusCode).toBe(200);
  expect(start.json()).toMatchObject({
    state: "connected",
    connected: true,
    source: "facebook",
    remote_account_id: PAGE_ID,
  });
});

afterAll(async () => {
  await app?.close();
  await collector?.close();
});

function signed(payload: unknown): { body: string; signature: string } {
  const body = JSON.stringify(payload);
  return {
    body,
    signature: `sha256=${createHmac("sha256", APP_SECRET).update(body).digest("hex")}`,
  };
}

function pollUpdates(): EventEnvelope[] {
  return collector.events.filter((event) => event.type === "poll_update");
}

describe("mock Meta bridge", () => {
  it("reports connected and echoes sent text", async () => {
    const send = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: CHAT_ID,
        kind: "text",
        text: "hello from the mock",
        media: null,
        poll: null,
        reply_to: null,
        thread_id: null,
      },
    });
    expect(send.statusCode).toBe(200);
    expect(send.json().remote_message_id).toMatch(/^mock-/);

    await waitFor(() =>
      collector.events.some(
        (event) =>
          event.type === "message" &&
          event.data.message.text === "hello from the mock",
      ),
    );

    const event = collector.events.find(
      (candidate) =>
        candidate.type === "message" &&
        candidate.data.message.text === "hello from the mock",
    );
    expect(event).toMatchObject({
      type: "message",
      user_id: USER_ID,
      account_id: FACEBOOK_ACCOUNT_ID,
      source: "facebook",
    });
  });

  it("rejects a start without the owner user_id", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/2f1c0000-0000-4000-8000-0000000000aa/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "instagram",
        event_url: collector.url,
        internal_base_url: collector.url,
        credentials: facebookCredentials(),
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("sends a local poll card and records a reply vote as poll_update", async () => {
    const send = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: CHAT_ID,
        poll: {
          question: "Lunch?",
          options: ["Pizza", "Sushi"],
          multiple: false,
          anonymous: false,
          native: false,
        },
      },
    });
    expect(send.statusCode).toBe(200);
    const pollMessageId = send.json().remote_message_id as string;
    expect(pollMessageId).toMatch(/^mock-/);

    // The mock echoes a reply to the card with "1", which the bridge parses as
    // a local vote. No Meta API call is involved.
    await waitFor(() => pollUpdates().length >= 1);
    const first = pollUpdates()[0];
    expect(first?.data.poll).toMatchObject({
      native: false,
      question: "Lunch?",
      votes: [{ option_id: "opt-1", voter_id: CHAT_ID }],
      totals: [
        { option_id: "opt-1", count: 1 },
        { option_id: "opt-2", count: 0 },
      ],
    });

    // A reaction on the card is also parsed locally. Option 2 replaces the
    // option-1 vote because this poll is single-choice.
    const reactionPayload = {
      object: "page",
      entry: [
        {
          id: PAGE_ID,
          time: 1_700_000_000_000,
          messaging: [
            {
              sender: { id: CHAT_ID },
              recipient: { id: PAGE_ID },
              timestamp: 1_700_000_000_000,
              reaction: {
                mid: pollMessageId,
                action: "react",
                emoji: "2️⃣",
              },
            },
          ],
        },
      ],
    };
    const { body, signature } = signed(reactionPayload);
    const webhook = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signature,
      },
      payload: body,
    });
    expect(webhook.statusCode).toBe(200);
    expect(webhook.json()).toMatchObject({ ok: true, processed: 1 });

    await waitFor(() =>
      pollUpdates().some(
        (event) =>
          event.data.poll.totals.some(
            (total) =>
              total.option_id === "opt-2" && total.count === 1,
          ),
      ),
    );
    const latest = pollUpdates().at(-1);
    expect(latest?.data.poll).toMatchObject({
      votes: [{ option_id: "opt-2", voter_id: CHAT_ID }],
      totals: [
        { option_id: "opt-1", count: 0 },
        { option_id: "opt-2", count: 1 },
      ],
    });
  });

  it("stops and reports disconnected", async () => {
    const stop = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(stop.statusCode).toBe(200);
    expect(stop.json()).toMatchObject({ state: "disconnected", connected: false });

    const status = await app.inject({
      method: "GET",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/status`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ state: "disconnected" });
  });
});
