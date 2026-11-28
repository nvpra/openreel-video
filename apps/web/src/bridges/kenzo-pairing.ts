export type KenzoPairingCredentials = {
  deviceId: string;
  deviceCredential: string;
  controllerCredential: string;
  websocketUrl: string;
  pairingExpiresAt: number;
};

/**
 * Creates a private relay room. Credentials are returned once and deliberately
 * not persisted here; the Android host must store its device credential using
 * platform-secure storage.
 */
export async function createKenzoPairing(relayBaseUrl: string): Promise<KenzoPairingCredentials> {
  const base = new URL(relayBaseUrl);
  if (base.protocol !== "https:" && base.hostname !== "localhost" && base.hostname !== "127.0.0.1") {
    throw new Error("Kenzo relay must use HTTPS");
  }
  const response = await fetch(new URL("/v1/pair", base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Kenzo pairing failed (${response.status})`);
  }
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object") throw new Error("Invalid pairing response");
  const value = payload as Record<string, unknown>;
  if (
    typeof value.deviceId !== "string" ||
    typeof value.deviceCredential !== "string" ||
    typeof value.controllerCredential !== "string" ||
    typeof value.websocketUrl !== "string" ||
    typeof value.pairingExpiresAt !== "number"
  ) {
    throw new Error("Invalid pairing response");
  }
  const socketUrl = new URL(value.websocketUrl);
  if (socketUrl.protocol !== "wss:" && socketUrl.hostname !== "localhost" && socketUrl.hostname !== "127.0.0.1") {
    throw new Error("Kenzo relay returned an insecure WebSocket URL");
  }
  return {
    deviceId: value.deviceId,
    deviceCredential: value.deviceCredential,
    controllerCredential: value.controllerCredential,
    websocketUrl: socketUrl.toString(),
    pairingExpiresAt: value.pairingExpiresAt,
  };
}
