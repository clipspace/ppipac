import type { MetaSource } from "../types.js";
import {
  BaseMetaSession,
  type AdapterSessionContext,
  type MetaAdapter,
  type MetaSession,
} from "./session.js";
import { INSTAGRAM_CAPABILITIES } from "./capabilities.js";
import {
  defaultGraphFactory,
  type GraphFactory,
} from "./graph-factory.js";

export interface InstagramMessagingAdapterOptions {
  graphFactory?: GraphFactory;
}

/**
 * Instagram Messaging adapter for professional accounts linked to a Facebook
 * Page. Personal Instagram DMs are not exposed by the official API.
 */
export class InstagramMessagingAdapter implements MetaAdapter {
  readonly name = "instagram-graph";
  readonly source: MetaSource = "instagram";
  readonly capabilities = INSTAGRAM_CAPABILITIES;
  private readonly graphFactory: GraphFactory;

  constructor(options: InstagramMessagingAdapterOptions = {}) {
    this.graphFactory = options.graphFactory ?? defaultGraphFactory;
  }

  createSession(context: AdapterSessionContext): MetaSession {
    return new BaseMetaSession({
      ...context,
      source: this.source,
      graph: this.graphFactory(context.credentials, context.config, this.source),
      capabilities: this.capabilities,
      adapterName: this.name,
    });
  }
}
