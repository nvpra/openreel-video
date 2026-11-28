import { describe, expect, it } from "vitest";
import worker, { KenzoRoom } from "./worker.mjs";

describe("Kenzo relay HTTP routes", () => {
  it("exposes a health endpoint", async () => {
    const response = await worker.fetch(new Request("https://relay.example/health"), {});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ service: "kenzo-relay", status: "ok" });
  });

  it("rejects unknown routes", async () => {
    const response = await worker.fetch(new Request("https://relay.example/nope"), {});
    expect(response.status).toBe(404);
  });

  it("rejects unapproved browser origins before creating a pairing", async () => {
    const response = await worker.fetch(new Request("https://relay.example/v1/pair", {
      method: "POST",
      headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
      body: "{}",
    }), { KENZO_ROOMS: {} });
    expect(response.status).toBe(403);
  });

  it("routes authenticated MCP traffic to the device-scoped durable room", async () => {
    let forwarded: Request | null = null;
    const id = "123e4567-e89b-12d3-a456-426614174000";
    const response = await worker.fetch(new Request(`https://relay.example/v1/mcp/${id}`, {
      method: "POST",
      headers: { Authorization: "Bearer controller-secret", "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }), {
      KENZO_ROOMS: {
        idFromName: (name: string) => name,
        get: () => ({
          fetch: async (request: Request) => {
            forwarded = request;
            return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }), {
              headers: { "content-type": "application/json" },
            });
          },
        }),
      },
    });
    expect(response.status).toBe(200);
    expect(forwarded).not.toBeNull();
    expect(new URL(forwarded!.url).pathname).toBe("/mcp");
    expect(forwarded!.headers.get("Authorization")).toBe("Bearer controller-secret");
  });
});

describe("Kenzo MCP Durable Object endpoint", () => {
  it("rejects missing controller credentials", async () => {
    const room = new KenzoRoom({
      storage: { get: async () => ({ controllerHash: "not-the-hash", expiresAt: Date.now() + 60_000 }) },
    }, {});
    const response = await room.fetch(new Request("https://room.internal/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }));
    expect(response.status).toBe(401);
  });

  it("returns the live registered editor tools to an authenticated MCP client", async () => {
    const credential = "test-controller-token";
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential));
    const hashHex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const room = new KenzoRoom({
      storage: {
        get: async (key: string) => key === "credentials"
          ? { controllerHash: hashHex, expiresAt: Date.now() + 60_000 }
          : { tools: [{ name: "timeline.get", inputSchema: { type: "object" } }] },
      },
    }, {});
    const response = await room.fetch(new Request("https://room.internal/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      jsonrpc: "2.0",
      id: 7,
      result: { tools: [{ name: "timeline.get" }] },
    });
  });
});

describe("Kenzo MCP request limits", () => {
  async function authorizedRoom() {
    const credential = "test-controller-token";
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential));
    const hashHex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const room = new KenzoRoom({
      storage: { get: async () => ({ controllerHash: hashHex, expiresAt: Date.now() + 60_000 }) },
    }, {});
    return { room, credential };
  }

  it("rejects non-JSON requests", async () => {
    const { room, credential } = await authorizedRoom();
    const response = await room.fetch(new Request("https://room.internal/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${credential}`, "Content-Type": "text/plain" },
      body: "not json",
    }));
    expect(response.status).toBe(415);
  });

  it("enforces the request size limit without relying on content-length", async () => {
    const { room, credential } = await authorizedRoom();
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", padding: "x".repeat(70 * 1024) });
    const response = await room.fetch(new Request("https://room.internal/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
      body,
    }));
    expect(response.status).toBe(413);
  });
});

describe("Kenzo pairing rate limiter", () => {
  it("allows five pairing attempts per ten-minute window and rejects the sixth", async () => {
    let attempts: number[] = [];
    const room = new KenzoRoom({
      storage: {
        get: async () => attempts,
        put: async (_key: string, value: number[]) => { attempts = value; },
      },
    }, {});
    for (let index = 0; index < 5; index += 1) {
      const response = await room.fetch(new Request("https://room.internal/_rate-limit", { method: "POST" }));
      expect(response.status).toBe(200);
    }
    const limited = await room.fetch(new Request("https://room.internal/_rate-limit", { method: "POST" }));
    expect(limited.status).toBe(429);
  });
});
