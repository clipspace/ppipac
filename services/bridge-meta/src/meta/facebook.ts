import type { MetaSource } from "../types.js";
import {
  BaseMetaSession,
  type AdapterSessionContext,
  type MetaAdapter,
  type MetaSession,
} from "./session.js";
import { FACEBOOK_CAPABILITIES } from "./capabilities.js";
import {
  defaultGraphFactory,
  type GraphFactory,
} from "./graph-factory.js";

export interface FacebookMessengerAdapterOptions {
  graphFactory?: GraphFactory;
}

/**
 * Facebook Messenger Pages adapter, using the official Graph Send API.
 * Personal Facebook profiles cannot be messaged through this API.
 */
export class FacebookMessengerAdapter implements MetaAdapter {
  readonly name = "facebook-graph";
  readonly source: MetaSource = "facebook";
  readonly capabilities = FACEBOOK_CAPABILITIES;
  private readonly graphFactory: GraphFactory;

  constructor(options: FacebookMessengerAdapterOptions = {}) {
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
