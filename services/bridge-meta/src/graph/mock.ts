import { randomUUID } from "node:crypto";

import type {
  GraphAttachmentInput,
  GraphClient,
  GraphMessageResponse,
} from "./client.js";

/** In-process stand-in for the Graph API used by MOCK_BRIDGES=1. */
export class MockGraphClient implements GraphClient {
  async sendMessage(
    _actorId: string,
    _accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GraphMessageResponse> {
    const recipient = body["recipient"];
    const recipientId =
      typeof recipient === "object" &&
      recipient !== null &&
      !Array.isArray(recipient) &&
      typeof (recipient as Record<string, unknown>)["id"] === "string"
        ? ((recipient as Record<string, unknown>)["id"] as string)
        : null;
    return {
      message_id: `mock-${randomUUID()}`,
      recipient_id: recipientId,
    };
  }

  async senderAction(
    _actorId: string,
    _accessToken: string,
    _body: Record<string, unknown>,
  ): Promise<void> {
    // No network in mock mode.
  }

  async uploadAttachment(
    _actorId: string,
    _accessToken: string,
    _input: GraphAttachmentInput,
  ): Promise<string> {
    return `mock-attachment-${randomUUID()}`;
  }

  async deleteMessage(
    _messageId: string,
    _accessToken: string,
  ): Promise<void> {
    // No network in mock mode.
  }

  async getNode(
    nodeId: string,
    _fields: string,
    _accessToken: string,
  ): Promise<Record<string, unknown>> {
    return {
      id: nodeId,
      name: "Mock Meta user",
      username: "mock_user",
      profile_pic: null,
    };
  }
}
