/**
 * Kenzo controller bridge.
 *
 * Connects a trusted controller to a paired Kenzo device through the relay.
 * It contains no model/AI calls: a ChatGPT connector or other approved host
 * decides which registered tool to invoke and supplies the arguments.
 */

export type KenzoControllerTool = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
};

export type KenzoControllerStatus = "connecting" | "online" | "offline" | "error";

export type KenzoControllerOptions = {
  relayUrl: string;
  deviceId: string;
  credential: string;
  onStatus?: (status: KenzoControllerStatus) => void;
  onTools?: (tools: KenzoControllerTool[]) => void;
  onResult?: (result: KenzoControllerResult) => void;
  onProtocolError?: (code: string) => void;
  socketFactory?: (url: string) => WebSocket;
  reconnect?: boolean;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
};

export type KenzoControllerResult = {
  id: string;
  status: "succeeded" | "failed" | "cancelled";
  result?: unknown;
  error?: string;
  reason?: string;
};

export type KenzoControllerCommand = {
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  expiresAt: number;
};

const MAX_FRAME_BYTES = 64 * 1024;
const COMMAND_ID = /^[a-zA-Z0-9_-]{8,128}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function randomCommandId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function createKenzoControllerBridge(options: KenzoControllerOptions) {
  let socket: WebSocket | null = null;
  let stopped = true;
  let authenticated = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryCount = 0;
  let tools: KenzoControllerTool[] = [];
  const pending = new Map<string, (result: KenzoControllerResult) => void>();
  const socketFactory = options.socketFactory ?? ((url) => new WebSocket(url));
  const baseDelay = Math.max(250, options.reconnectBaseMs ?? 1_000);
  const maxDelay = Math.max(baseDelay, options.reconnectMaxMs ?? 30_000);

  function emitStatus(status: KenzoControllerStatus) {
    options.onStatus?.(status);
  }

  function send(payload: Record<string, unknown>): boolean {
    if (!socket || socket.readyState !== WebSocket.OPEN || !authenticated) return false;
    const raw = JSON.stringify(payload);
    if (new TextEncoder().encode(raw).byteLength > MAX_FRAME_BYTES) {
      options.onProtocolError?.("message_too_large");
      return false;
    }
    socket.send(raw);
    return true;
  }

  function settleResult(message: Record<string, unknown>) {
    if (typeof message.id !== "string" || !COMMAND_ID.test(message.id)) return;
    const status = message.status;
    if (status !== "succeeded" && status !== "failed" && status !== "cancelled") return;
    const result: KenzoControllerResult = {
      id: message.id,
      status,
      ...(message.result !== undefined ? { result: message.result } : {}),
      ...(typeof message.error === "string" ? { error: message.error } : {}),
      ...(typeof message.reason === "string" ? { reason: message.reason } : {}),
    };
    pending.get(result.id)?.(result);
    pending.delete(result.id);
    options.onResult?.(result);
  }

  function handleMessage(raw: string) {
    if (new TextEncoder().encode(raw).byteLength > MAX_FRAME_BYTES) {
      options.onProtocolError?.("message_too_large");
      socket?.close(1009, "Message too large");
      return;
    }
    let value: unknown;
    try { value = JSON.parse(raw); } catch {
      options.onProtocolError?.("invalid_json");
      return;
    }
    if (!isRecord(value) || typeof value.type !== "string") return;

    switch (value.type) {
      case "authenticated":
        if (value.role !== "controller") {
          options.onProtocolError?.("unexpected_role");
          socket?.close(4001, "Unexpected relay role");
          return;
        }
        authenticated = true;
        retryCount = 0;
        emitStatus("online");
        break;
      case "authentication_failed":
        authenticated = false;
        emitStatus("error");
        socket?.close(4001, "Authentication failed");
        break;
      case "peer_offline":
        // Device may be reconnecting. Keep the controller socket alive.
        break;
      case "register_tools": {
        if (!authenticated || !Array.isArray(value.tools)) return;
        const next = value.tools.filter((item): item is Record<string, unknown> =>
          isRecord(item) &&
          typeof item.name === "string" &&
          /^[a-zA-Z0-9_.-]{1,100}$/.test(item.name) &&
          isRecord(item.inputSchema),
        ).map((item) => ({
          name: item.name as string,
          ...(typeof item.description === "string" ? { description: item.description } : {}),
          inputSchema: item.inputSchema as Record<string, unknown>,
          readOnly: item.readOnly === true,
          destructive: item.destructive === true,
        }));
        tools = next;
        options.onTools?.([...tools]);
        break;
      }
      case "command_result":
        settleResult(value);
        break;
      case "command_rejected":
        if (typeof value.id === "string" && COMMAND_ID.test(value.id)) {
          const result: KenzoControllerResult = {
            id: value.id,
            status: "failed",
            reason: typeof value.reason === "string" ? value.reason : "command_rejected",
            ...(typeof value.detail === "string" ? { error: value.detail } : {}),
          };
          pending.get(value.id)?.(result);
          pending.delete(value.id);
          options.onResult?.(result);
        }
        break;
      case "protocol_error":
        options.onProtocolError?.(typeof value.code === "string" ? value.code : "protocol_error");
        break;
      default:
        break;
    }
  }

  function scheduleReconnect() {
    if (stopped || options.reconnect === false || retryTimer) return;
    const delay = Math.min(maxDelay, baseDelay * (2 ** Math.min(retryCount, 8)));
    retryCount += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect();
    }, delay);
  }

  function connect() {
    if (!stopped && socket && socket.readyState <= WebSocket.OPEN) return;
    stopped = false;
    authenticated = false;
    emitStatus("connecting");
    try {
      const current = socketFactory(options.relayUrl);
      socket = current;
      current.addEventListener("open", () => {
        if (socket !== current || stopped) return;
        current.send(JSON.stringify({
          type: "authenticate",
          deviceId: options.deviceId,
          credential: options.credential,
        }));
      });
      current.addEventListener("message", (event) => {
        if (socket !== current || typeof event.data !== "string") return;
        handleMessage(event.data);
      });
      current.addEventListener("error", () => {
        if (socket === current) emitStatus("error");
      });
      current.addEventListener("close", () => {
        if (socket !== current) return;
        socket = null;
        authenticated = false;
        tools = [];
        options.onTools?.([]);
        emitStatus("offline");
        scheduleReconnect();
      });
    } catch {
      emitStatus("error");
      scheduleReconnect();
    }
  }

  function sendCommand(
    tool: string,
    args: Record<string, unknown>,
    settings: { id?: string; ttlMs?: number } = {},
  ): Promise<KenzoControllerResult> {
    if (!authenticated) return Promise.reject(new Error("Kenzo device is not connected"));
    if (!tools.some((item) => item.name === tool)) return Promise.reject(new Error("Tool is not registered by the device"));
    if (!isRecord(args)) return Promise.reject(new Error("Command arguments must be an object"));
    const id = settings.id ?? randomCommandId();
    if (!COMMAND_ID.test(id)) return Promise.reject(new Error("Invalid command ID"));
    if (pending.has(id)) return Promise.reject(new Error("Command ID is already pending"));
    const ttlMs = Math.min(5 * 60 * 1000, Math.max(1_000, settings.ttlMs ?? 60_000));
    const command: KenzoControllerCommand = { id, tool, arguments: args, expiresAt: Date.now() + ttlMs };
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Kenzo command timed out"));
      }, ttlMs);
      pending.set(id, (result) => {
        clearTimeout(timeout);
        resolve(result);
      });
      if (!send({ type: "command", ...command })) {
        clearTimeout(timeout);
        pending.delete(id);
        reject(new Error("Unable to send command"));
      }
    });
  }

  function disconnect() {
    stopped = true;
    authenticated = false;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    socket?.close(1000, "Controller disconnected");
    socket = null;
    for (const [id, resolve] of pending) {
      resolve({ id, status: "failed", reason: "controller_disconnected" });
    }
    pending.clear();
    tools = [];
    options.onTools?.([]);
    emitStatus("offline");
  }

  return {
    connect,
    disconnect,
    sendCommand,
    get connected() { return authenticated && socket?.readyState === WebSocket.OPEN; },
    get registeredTools() { return [...tools]; },
    get pendingCount() { return pending.size; },
  };
}
