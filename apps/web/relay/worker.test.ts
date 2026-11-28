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
});
