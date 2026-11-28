const MAX_FRAME_BYTES = 64 * 1024;
const PAIRING_TTL_MS = 24 * 60 * 60 * 1000;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const ALLOWED_ORIGINS = new Set([
  "https://openreel.pages.dev",
  "https://openreel-preview.pages.dev",
  "https://openreel.video",
  "https://app.openreel.video",
  "http://localhost:5173",
  "http://localhost:4173",
]);

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function digest(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function readJsonLimited(request) {
  if (!request.body) throw new Error("empty_body");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_FRAME_BYTES) {
      await reader.cancel();
      throw new Error("body_too_large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function allowedOrigin(request) {
  const origin = request.headers.get("Origin");
  return origin && ALLOWED_ORIGINS.has(origin) ? origin : null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ service: "kenzo-relay", status: "ok" });

    if (url.pathname === "/v1/pair" && request.method === "POST") {
      const origin = allowedOrigin(request);
      if (request.headers.has("Origin") && !origin) return json({ error: "origin_not_allowed" }, 403);
      const clientIp = request.headers.get("CF-Connecting-IP");
      if (clientIp) {
        const limiterId = env.KENZO_ROOMS.idFromName("pairing-rate:" + clientIp);
        const limiter = env.KENZO_ROOMS.get(limiterId);
        const rateResponse = await limiter.fetch("https://kenzo-room.internal/_rate-limit", { method: "POST" });
        if (rateResponse.status === 429) {
          return json({ error: "pairing_rate_limited", retryAfterSeconds: 600 }, 429, { "retry-after": "600" });
        }
      }
      const deviceId = crypto.randomUUID();
      const deviceCredential = randomToken();
      const controllerCredential = randomToken();
      const roomId = env.KENZO_ROOMS.idFromName(deviceId);
      const room = env.KENZO_ROOMS.get(roomId);
      const initialized = await room.fetch("https://kenzo-room.internal/_initialize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          deviceHash: await digest(deviceCredential),
          controllerHash: await digest(controllerCredential),
          expiresAt: Date.now() + ROOM_TTL_MS,
        }),
      });
      if (!initialized.ok) return json({ error: "pairing_initialization_failed" }, 502);
      return json({
        deviceId,
        deviceCredential,
        controllerCredential,
        websocketUrl: `wss://${url.host}/v1/connect/${deviceId}`,
        pairingExpiresAt: Date.now() + PAIRING_TTL_MS,
        warning: "Save both credentials now. They are shown only once.",
      }, 201, origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {});
    }

    const mcpMatch = url.pathname.match(/^\/v1\/mcp\/([0-9a-f-]{36})$/i);
    if (mcpMatch && request.method === "POST") {
      const id = env.KENZO_ROOMS.idFromName(mcpMatch[1]);
      const internal = new URL(request.url);
      internal.pathname = "/mcp";
      return env.KENZO_ROOMS.get(id).fetch(new Request(internal, request));
    }

    const match = url.pathname.match(/^\/v1\/connect\/([0-9a-f-]{36})$/i);
    if (match) {
      const id = env.KENZO_ROOMS.idFromName(match[1]);
      const connectUrl = new URL(request.url);
      connectUrl.pathname = "/connect";
      return env.KENZO_ROOMS.get(id).fetch(new Request(connectUrl, request));
    }

    if (request.method === "OPTIONS" && url.pathname === "/v1/pair") {
      const origin = allowedOrigin(request);
      if (!origin) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "content-type",
          "access-control-max-age": "600",
          vary: "Origin",
        },
      });
    }
    return json({ error: "not_found" }, 404);
  },
};

export class KenzoRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.pendingCalls = new Map();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/_rate-limit" && request.method === "POST") {
      const now = Date.now();
      const windowMs = 10 * 60 * 1000;
      const attempts = (await this.state.storage.get("pairAttempts") || []).filter((time) => now - time < windowMs);
      if (attempts.length >= 5) {
        await this.state.storage.put("pairAttempts", attempts);
        return json({ error: "rate_limited" }, 429, { "retry-after": "600" });
      }
      attempts.push(now);
      await this.state.storage.put("pairAttempts", attempts);
      return json({ ok: true, remaining: 5 - attempts.length });
    }

    if (url.pathname === "/_initialize" && request.method === "POST") {
      const data = await request.json();
      if (typeof data.deviceHash !== "string" || typeof data.controllerHash !== "string" ||
          typeof data.expiresAt !== "number" || data.expiresAt <= Date.now()) {
        return json({ error: "invalid_initialization" }, 400);
      }
      const existing = await this.state.storage.get("credentials");
      if (existing) return json({ error: "room_already_initialized" }, 409);
      await this.state.storage.put("credentials", {
        deviceHash: data.deviceHash,
        controllerHash: data.controllerHash,
        expiresAt: data.expiresAt,
      });
      return json({ ok: true });
    }

    if (url.pathname === "/mcp" && request.method === "POST") {
      const authorization = request.headers.get("Authorization") || "";
      const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      const credentials = await this.state.storage.get("credentials");
      if (!credentials || credentials.expiresAt <= Date.now() ||
          !token || !constantTimeEqual(await digest(token), credentials.controllerHash)) {
        return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized controller" } }, 401);
      }
      if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
        return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Content-Type must be application/json" } }, 415);
      }
      let rpc;
      try { rpc = await readJsonLimited(request); } catch (error) {
        const tooLarge = error instanceof Error && error.message === "body_too_large";
        return json({ jsonrpc: "2.0", id: null, error: { code: tooLarge ? -32600 : -32700, message: tooLarge ? "Request too large" : "Parse error" } }, tooLarge ? 413 : 400);
      }
      if (!rpc || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
        return json({ jsonrpc: "2.0", id: rpc?.id ?? null, error: { code: -32600, message: "Invalid JSON-RPC request" } }, 400);
      }
      if (rpc.method === "notifications/initialized" || rpc.method === "notifications/cancelled") {
        return new Response(null, { status: 202 });
      }
      if (rpc.method === "initialize") {
        return json({
          jsonrpc: "2.0", id: rpc.id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: "kenzo-video-editor", version: "0.1.0" },
          },
        });
      }
      if (rpc.method === "ping") return json({ jsonrpc: "2.0", id: rpc.id, result: {} });
      if (rpc.method === "tools/list") {
        const registry = await this.state.storage.get("registeredTools");
        return json({ jsonrpc: "2.0", id: rpc.id, result: { tools: registry?.tools ?? [] } });
      }
      if (rpc.method === "tools/call") {
        if (this.pendingCalls.size >= 4) {
          return json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32003, message: "Kenzo command queue is busy; retry shortly" } }, 429);
        }
        const params = rpc.params || {};
        if (typeof params.name !== "string" || !params.arguments || typeof params.arguments !== "object" || Array.isArray(params.arguments)) {
          return json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32602, message: "Invalid tool call parameters" } }, 400);
        }
        const registry = await this.state.storage.get("registeredTools");
        const tool = registry?.tools?.find((item) => item.name === params.name);
        if (!tool) return json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32602, message: "Tool is not available on the paired device" } }, 404);
        if (new TextEncoder().encode(JSON.stringify(params.arguments)).byteLength > 48 * 1024) {
          return json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32602, message: "Tool arguments exceed the 48 KB limit" } }, 413);
        }
        const device = this.state.getWebSockets().find((peer) => peer.deserializeAttachment()?.role === "device");
        if (!device) return json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32002, message: "Kenzo device is offline" } }, 503);
        const commandId = crypto.randomUUID().replace(/-/g, "");
        const expiresAt = Date.now() + 55_000;
        const responsePromise = new Promise((resolve) => {
          const timer = setTimeout(() => {
            this.pendingCalls.delete(commandId);
            resolve({ status: "failed", error: "Kenzo command timed out" });
          }, 55_000);
          this.pendingCalls.set(commandId, (result) => {
            clearTimeout(timer);
            resolve(result);
          });
        });
        try {
          device.send(JSON.stringify({
            type: "command", id: commandId, tool: params.name,
            arguments: params.arguments, expiresAt,
          }));
        } catch {
          this.pendingCalls.delete(commandId);
          return json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32002, message: "Could not reach Kenzo device" } }, 503);
        }
        const execution = await responsePromise;
        const succeeded = execution.status === "succeeded";
        const result = execution.result;
        const content = Array.isArray(result?.content) ? result.content : [
          { type: "text", text: execution.error || execution.reason || (succeeded ? "Command completed" : "Command failed") },
        ];
        return json({
          jsonrpc: "2.0", id: rpc.id,
          result: { content, isError: !succeeded, structuredContent: { commandId, status: execution.status } },
        });
      }
      return json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: "Method not found" } }, 404);
    }

    if (url.pathname !== "/connect" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "websocket_upgrade_required" }, 426);
    }
    const credentials = await this.state.storage.get("credentials");
    if (!credentials || credentials.expiresAt <= Date.now()) return json({ error: "pairing_expired" }, 410);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ role: null });
    server.send(JSON.stringify({ type: "authenticate_required" }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, message) {
    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
    if (new TextEncoder().encode(raw).byteLength > MAX_FRAME_BYTES) {
      socket.send(JSON.stringify({ type: "protocol_error", code: "message_too_large" }));
      socket.close(1009, "Message too large");
      return;
    }

    let payload;
    try { payload = JSON.parse(raw); } catch {
      socket.send(JSON.stringify({ type: "protocol_error", code: "invalid_json" }));
      return;
    }

    const attachment = socket.deserializeAttachment() || { role: null };
    if (!attachment.role) {
      if (payload?.type !== "authenticate" || typeof payload.deviceId !== "string" ||
          typeof payload.credential !== "string" || payload.deviceId.length > 64 || payload.credential.length > 256) {
        socket.send(JSON.stringify({ type: "authentication_failed" }));
        socket.close(4001, "Authentication required");
        return;
      }
      const credentials = await this.state.storage.get("credentials");
      if (!credentials || credentials.expiresAt <= Date.now()) {
        socket.send(JSON.stringify({ type: "authentication_failed" }));
        socket.close(4001, "Pairing expired");
        return;
      }
      const suppliedHash = await digest(payload.credential);
      const role = constantTimeEqual(suppliedHash, credentials.deviceHash) ? "device" :
        constantTimeEqual(suppliedHash, credentials.controllerHash) ? "controller" : null;
      if (!role) {
        socket.send(JSON.stringify({ type: "authentication_failed" }));
        socket.close(4001, "Invalid credential");
        return;
      }
      const sockets = this.state.getWebSockets();
      for (const peer of sockets) {
        const peerRole = peer.deserializeAttachment()?.role;
        if (peerRole === role && peer !== socket) peer.close(4000, "Replaced by a newer connection");
      }
      socket.serializeAttachment({ role });
      socket.send(JSON.stringify({ type: "authenticated", role }));
      // A controller may connect after the device has registered its tools.
      // Replay the latest registry so pairing order does not matter.
      if (role === "controller") {
        const registry = await this.state.storage.get("registeredTools");
        if (registry) socket.send(JSON.stringify(registry));
      }
      return;
    }

    if (attachment.role === "device" && payload?.type === "command_result" && typeof payload.id === "string") {
      const settle = this.pendingCalls.get(payload.id);
      if (settle) {
        this.pendingCalls.delete(payload.id);
        settle(payload);
      }
    }

    // Keep only the latest, bounded tool manifest so a controller that
    // reconnects can discover the device capabilities without a new pairing.
    if (attachment.role === "device" && payload?.type === "register_tools" && Array.isArray(payload.tools)) {
      await this.state.storage.put("registeredTools", {
        type: "register_tools",
        tools: payload.tools.slice(0, 200),
      });
    }

    const peers = this.state.getWebSockets();
    const targetRole = attachment.role === "device" ? "controller" : "device";
    let delivered = false;
    for (const peer of peers) {
      if (peer === socket || peer.deserializeAttachment()?.role !== targetRole) continue;
      try { peer.send(raw); delivered = true; } catch { /* stale socket */ }
    }
    if (!delivered) socket.send(JSON.stringify({ type: "peer_offline" }));
  }

  webSocketClose(socket) {
    try { socket.close(1000, "Connection closed"); } catch { /* already closed */ }
  }

  webSocketError(socket) {
    try { socket.close(1011, "WebSocket error"); } catch { /* already closed */ }
  }
}
