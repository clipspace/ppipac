import { loadConfig } from "./config.js";
import { buildServer } from "./server.js";

const config = loadConfig();

if (config.bridgeToken === "") {
  console.warn(
    "[snapchat-bridge] BRIDGE_TOKEN_SNAPCHAT/BRIDGE_TOKEN is empty; all /accounts routes will reject requests",
  );
}

const app = buildServer(config);

async function main(): Promise<void> {
  try {
    await app.listen({ port: config.port, host: config.bindAddr });
    app.log.info(
      { port: config.port, bindAddr: config.bindAddr },
      "snapchat-bridge listening",
    );
  } catch (error) {
    app.log.error(
      { errorType: error instanceof Error ? error.name : "unknown" },
      "failed to start snapchat-bridge",
    );
    process.exit(1);
  }
}

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, "shutting down snapchat-bridge");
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
