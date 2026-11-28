import { describe, expect, it, vi } from "vitest";
import { createKenzoControllerBridge } from "./kenzo-controller-bridge";

class MockSocket extends EventTarget {
  static OPEN = 1;
  static CONNECTING = 0;
  readyState = MockSocket.CONNECTING;
  sent: string[] = [];
  close = vi.fn(() => { this.readyState = 3; });
  send = vi.fn((value: string) => this.sent.push(value));
  open() { this.readyState = MockSocket.OPEN; this.dispatchEvent(new Event("open")); }
  message(value: unknown) {
    const event = new Event("message");
    Object.defineProperty(event, "data", { value: JSON.stringify(value) });
    this.dispatchEvent(event);
  }
}

describe("Kenzo controller bridge", () => {
  it("authenticates, receives tool registry and sends a command", async () => {
    const socket = new MockSocket();
    const onTools = vi.fn();
    const bridge = createKenzoControllerBridge({
      relayUrl: "wss://relay.example/connect",
      deviceId: "device-1",
      credential: "controller-secret",
      socketFactory: () => socket as unknown as WebSocket,
      reconnect: false,
      onTools,
    });
    bridge.connect();
    socket.open();
    expect(JSON.parse(socket.sent[0])).toMatchObject({ type: "authenticate", deviceId: "device-1" });
    socket.message({ type: "authenticated", role: "controller" });
    socket.message({
      type: "register_tools",
      tools: [{ name: "clip.trim", inputSchema: { type: "object" }, readOnly: false }],
    });
    expect(bridge.connected).toBe(true);
    expect(onTools).toHaveBeenCalledWith([
      { name: "clip.trim", inputSchema: { type: "object" }, readOnly: false, destructive: false },
    ]);
    const resultPromise = bridge.sendCommand("clip.trim", { clipId: "clip-1" }, { id: "command_123" });
    expect(JSON.parse(socket.sent[1])).toMatchObject({
      type: "command", id: "command_123", tool: "clip.trim", arguments: { clipId: "clip-1" },
    });
    socket.message({ type: "command_result", id: "command_123", status: "succeeded", result: { content: [] } });
    await expect(resultPromise).resolves.toMatchObject({ id: "command_123", status: "succeeded" });
    bridge.disconnect();
  });

  it("rejects commands before authentication and unknown tools", async () => {
    const socket = new MockSocket();
    const bridge = createKenzoControllerBridge({
      relayUrl: "wss://relay.example/connect",
      deviceId: "device-1",
      credential: "secret",
      socketFactory: () => socket as unknown as WebSocket,
      reconnect: false,
    });
    await expect(bridge.sendCommand("clip.trim", {})).rejects.toThrow("not connected");
    bridge.connect();
    socket.open();
    socket.message({ type: "authenticated", role: "controller" });
    await expect(bridge.sendCommand("clip.trim", {})).rejects.toThrow("not registered");
    bridge.disconnect();
  });
});
