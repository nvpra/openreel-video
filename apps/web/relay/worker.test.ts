import { describe, expect, it } from "vitest";
import worker from "./worker.mjs";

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
