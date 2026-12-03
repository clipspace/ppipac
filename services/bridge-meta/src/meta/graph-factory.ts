import type { MetaConfig } from "../config.js";
import { HttpGraphClient, type GraphClient } from "../graph/client.js";
import type { MetaCredentials, MetaSource } from "../types.js";

export type GraphFactory = (
  credentials: MetaCredentials,
  config: MetaConfig,
  source: MetaSource,
) => GraphClient;

export const defaultGraphFactory: GraphFactory = (
  credentials,
  config,
  _source,
) =>
  new HttpGraphClient({
    baseUrl: credentials.graph_base_url ?? config.graphBaseUrl,
    version: credentials.graph_api_version ?? config.graphApiVersion,
    timeoutMs: config.graphRequestTimeoutMs,
  });
