import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";
import type { EventEnvelope } from "../src/types.js";
import type { EventCollector } from "./helpers.js";
import {
  APP_SECRET,
  CHAT_ID,
  FACEBOOK_ACCOUNT_ID,
  IG_USER_ID,
  INSTAGRAM_ACCOUNT_ID,
  PAGE_ID,
  TOKEN,
  USER_ID,
  VERIFY_TOKEN,
  facebookCredentials,
  instagramCredentials,
  startEventCollector,
  testConfig,
  waitFor,
} from "./helpers.js";

let app: ReturnType<typeof buildServer>;
let collector: EventCollector;

const OTHER_ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000012";
const OTHER_PAGE_ID = "page-other-tenant";
const OTHER_APP_SECRET = "other-app-secret";

beforeAll(async () => {
  collector = await startEventCollector();
  app = buildServer(
    testConfig({
      allowedOrigins: [new URL(collector.url).origin],
    }),
  );

  const facebook = await app.inject({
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
  expect(facebook.statusCode).toBe(200);
  expect(facebook.json()).toMatchObject({ state: "connected", connected: true });

  const instagram = await app.inject({
    method: "POST",
    url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/start`,
    headers: { "x-bridge-token": TOKEN },
    payload: {
      source: "instagram",
      user_id: USER_ID,
      event_url: collector.url,
      internal_base_url: collector.url,
      credentials: instagramCredentials(),
    },
  });
  expect(instagram.statusCode).toBe(200);
  expect(instagram.json()).toMatchObject({ state: "connected", connected: true });

  const other = await app.inject({
    method: "POST",
    url: `/accounts/${OTHER_ACCOUNT_ID}/start`,
    headers: { "x-bridge-token": TOKEN },
    payload: {
      source: "facebook",
      user_id: USER_ID,
      event_url: collector.url,
      internal_base_url: collector.url,
      credentials: facebookCredentials({
        app_secret: OTHER_APP_SECRET,
        page_id: OTHER_PAGE_ID,
        page_access_token: "other-page-token",
      }),
    },
  });
  expect(other.statusCode).toBe(200);
  expect(other.json()).toMatchObject({ state: "connected", connected: true });
});

afterAll(async () => {
  await app?.close();
  await collector?.close();
});

function signed(payload: unknown): { body: string; signature: string } {
  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", APP_SECRET)
    .update(body)
    .digest("hex");
  return { body, signature: `sha256=${signature}` };
}

function messagePayload(overrides: {
  object?: string;
  entryId?: string;
  senderId?: string;
  mid?: string;
  text?: string;
} = {}): unknown {
  const object = overrides.object ?? "page";
  const entryId = overrides.entryId ?? PAGE_ID;
  return {
    object,
    entry: [
      {
        id: entryId,
        time: 1_700_000_000_000,
        messaging: [
          {
            sender: { id: overrides.senderId ?? CHAT_ID },
            recipient: { id: entryId },
            timestamp: 1_700_000_000_000,
            message: {
              mid: overrides.mid ?? "mid-webhook-1",
              text: overrides.text ?? "hello from meta",
            },
          },
        ],
      },
    ],
  };
}

function findMessage(
  predicate: (event: EventEnvelope) => boolean,
): EventEnvelope | undefined {
  return collector.events.find(
    (event) => event.type === "message" && predicate(event),
  );
}

describe("webhook verification", () => {
  it("returns the hub challenge for the configured verify token", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=challenge-123`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.payload).toBe("challenge-123");
  });

  it("rejects an unknown verify token", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=x`,
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("unauthorized");
  });

  it("rejects a malformed verification request", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/webhook?hub.challenge=x`,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });
});

describe("webhook signatures", () => {
  it("rejects a missing signature", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify(messagePayload()),
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("unauthorized");
  });

  it("rejects an invalid signature", async () => {
    const body = JSON.stringify(messagePayload());
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": `sha256=${"0".repeat(64)}`,
      },
      payload: body,
    });
    expect(response.statusCode).toBe(401);
  });

  it("rejects an unsigned malformed body before JSON parsing", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": `sha256=${"0".repeat(64)}`,
      },
      payload: "{",
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("unauthorized");
  });

  it("rejects a tampered body", async () => {
    const { signature } = signed(messagePayload({ mid: "mid-original" }));
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signature,
      },
      payload: JSON.stringify(messagePayload({ mid: "mid-tampered" })),
    });
    expect(response.statusCode).toBe(401);
  });

  it("accepts a valid signature and emits a normalized Facebook message", async () => {
    const { body, signature } = signed(
      messagePayload({ mid: "mid-facebook-1", text: "facebook hello" }),
    );
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signature,
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: 1 });

    await waitFor(() =>
      findMessage(
        (event) =>
          event.source === "facebook" &&
          event.account_id === FACEBOOK_ACCOUNT_ID &&
          event.data.message.text === "facebook hello",
      ) !== undefined,
    );
    const event = findMessage(
      (envelope) => envelope.data.message.text === "facebook hello",
    );
    expect(event).toMatchObject({
      type: "message",
      user_id: USER_ID,
      account_id: FACEBOOK_ACCOUNT_ID,
      source: "facebook",
    });
    expect(event?.data.message).toMatchObject({
      remote_id: "mid-facebook-1",
      sender_remote_id: CHAT_ID,
      direction: "incoming",
      kind: "text",
      text: "facebook hello",
    });
  });

  it("accepts an Instagram webhook for the professional account", async () => {
    const { body, signature } = signed(
      messagePayload({
        object: "instagram",
        entryId: IG_USER_ID,
        mid: "mid-instagram-1",
        text: "instagram hello",
      }),
    );
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signature,
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: 1 });

    await waitFor(() =>
      findMessage(
        (event) =>
          event.source === "instagram" &&
          event.data.message.text === "instagram hello",
      ) !== undefined,
    );
  });

  it("acknowledges but ignores entries for unknown pages", async () => {
    const { body, signature } = signed(
      messagePayload({ entryId: "page-unknown", mid: "mid-unknown" }),
    );
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signature,
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: 0, ignored: 1 });
  });

  it("does not let one tenant's app secret sign an event for another tenant's page", async () => {
    // This body is correctly signed with APP_SECRET (account A) but claims the
    // page id of an account whose app secret is OTHER_APP_SECRET (account B).
    const { body, signature } = signed(
      messagePayload({
        entryId: OTHER_PAGE_ID,
        mid: "mid-cross-tenant",
        text: "forged cross-tenant event",
      }),
    );
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signature,
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      ok: true,
      processed: 0,
      ignored: 1,
    });
    expect(
      collector.events.some(
        (event) => event.data.message?.text === "forged cross-tenant event",
      ),
    ).toBe(false);
  });

  it("accepts the other tenant with its own app secret", async () => {
    const payload = JSON.stringify(
      messagePayload({
        entryId: OTHER_PAGE_ID,
        mid: "mid-other-tenant",
        text: "other tenant hello",
      }),
    );
    const signature = `sha256=${createHmac("sha256", OTHER_APP_SECRET)
      .update(payload)
      .digest("hex")}`;
    const response = await app.inject({
      method: "POST",
      url: "/webhook",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signature,
      },
      payload,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: 1 });
  });
});
