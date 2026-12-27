import { loadConfig } from "./config.js";
import { buildServer } from "./server.js";

const config = loadConfig();

if (config.bridgeToken === "") {
  console.warn(
    "[bridge-meta] BRIDGE_TOKEN is empty; all /accounts routes will reject requests",
  );
}
if (config.mockBridges) {
  console.warn("[bridge-meta] MOCK_BRIDGES=1: no Meta network calls will be made");
}

const app = buildServer(config);

async function main(): Promise<void> {
  try {
    await app.listen({ port: config.port, host: config.bindAddr });
    app.log.info(
      {
        port: config.port,
        mock: config.mockBridges,
        graphVersion: config.graphApiVersion,
      },
      "bridge-meta listening",
    );
  } catch (error) {
    app.log.error(
      { errorType: error instanceof Error ? error.name : "unknown" },
      "failed to start bridge-meta",
    );
    process.exit(1);
  }
}

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, "shutting down bridge-meta");
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error(
      { errorType: error instanceof Error ? error.name : "unknown" },
      "failed to shut down cleanly",
    );
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

void main();
