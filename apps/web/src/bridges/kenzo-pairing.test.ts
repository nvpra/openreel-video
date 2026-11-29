import { afterEach, describe, expect, it, vi } from "vitest";
import { createKenzoPairing } from "./kenzo-pairing";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createKenzoPairing", () => {
  it("requests a new private relay session and returns one-time credentials", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      deviceId: "device-123",
      deviceCredential: "device-secret",
      controllerCredential: "controller-secret",
      websocketUrl: "wss://relay.example/v1/connect/device-123",
      pairingExpiresAt: 1_900_000_000_000,
    }), { status: 201, headers: { "content-type": "application/json" } }));

    const pairing = await createKenzoPairing("https://relay.example");
    expect(fetchMock).toHaveBeenCalledWith(new URL("/v1/pair", "https://relay.example/"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
    });
    expect(pairing.controllerCredential).toBe("controller-secret");
    expect(pairing.websocketUrl).toBe("wss://relay.example/v1/connect/device-123");
  });

  it("rejects insecure remote relay endpoints", async () => {
    await expect(createKenzoPairing("http://relay.example")).rejects.toThrow("must use HTTPS");
  });

  it("rejects malformed relay responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 201 }));
    await expect(createKenzoPairing("https://relay.example")).rejects.toThrow("Invalid pairing response");
  });
});
