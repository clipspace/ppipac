export interface BridgeConfig {
  port: number;
  bindAddr: string;
  bridgeToken: string;
  logLevel: string;
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 3001;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`BRIDGE_PORT must be a valid TCP port, got: ${raw}`);
  }
  return parsed;
}

export function loadConfig(): BridgeConfig {
  return {
    port: parsePort(process.env["BRIDGE_PORT"]),
    bindAddr: process.env["BRIDGE_BIND_ADDR"] ?? "127.0.0.1",
    bridgeToken: process.env["BRIDGE_TOKEN"] ?? "",
    logLevel: process.env["LOG_LEVEL"] ?? "info",
  };
}
