import { buildServer } from "./server.js";
import { loadConfig } from "./config.js";

const config = loadConfig();

if (config.bridgeToken === "") {
  console.warn(
    "[bridge-chat] BRIDGE_TOKEN is empty; all account routes will reject requests",
  );
}

if (config.mockBridges) {
  console.warn("[bridge-chat] MOCK_BRIDGES=1: deterministic mock adapters in use");
}

const app = buildServer(config);

async function main(): Promise<void> {
  try {
    await app.listen({ port: config.port, host: config.bindAddr });
  } catch (error) {
    app.log.error(error, "failed to start bridge-chat");
    process.exit(1);
  }
}

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, "shutting down bridge-chat");
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error(error, "failed to shut down cleanly");
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

void main();
