/**
 * Kenzo remote command transport.
 *
 * This module contains no AI/model calls. It only transports authenticated,
 * schema-validated tool requests from the relay to an injected OpenReel tool
 * executor. Pairing credentials are supplied by the host and are never put
 * in the WebSocket URL or persisted by this module.
 */

export type KenzoToolDefinition = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  readOnly?: boolean;
  /** Destructive operations (permanent delete, overwrite, reset) always require approval. */
  destructive?: boolean;
};

export type KenzoRemoteCommand = {
  type: "command";
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  expiresAt: number;
};

export type KenzoCommandResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

export type KenzoBridgeOptions = {
  relayUrl: string;
  deviceId: string;
  credential: string;
  tools: KenzoToolDefinition[];
  executeTool: (name: string, args: Record<string, unknown>) => Promise<KenzoCommandResult>;
  confirmMutation: (command: KenzoRemoteCommand, tool: KenzoToolDefinition) => Promise<boolean>;
  onStatus?: (status: "connecting" | "online" | "offline" | "error") => void;
  onCommand?: (command: KenzoRemoteCommand, state: "received" | "awaiting_confirmation" | "executing" | "finished") => void;
};

const MAX_MESSAGE_BYTES = 64 * 1024;
const ID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeJson(value: unknown): string {
  return JSON.stringify(value);
}

const MAX_COMMAND_TTL_MS = 5 * 60 * 1000;
const REPLAY_WINDOW_MS = 10 * 60 * 1000;
const MAX_REPLAY_IDS = 2_000;

/** Validate the practical JSON Schema subset used by OpenReel agent tools. */
export function validateKenzoToolArguments(value: unknown, schema: Record<string, unknown>, path = "arguments"): string | null {
  const type = schema.type;
  if (typeof type === "string") {
    const valid =
      type === "object" ? isRecord(value) :
      type === "array" ? Array.isArray(value) :
      type === "string" ? typeof value === "string" :
      type === "number" ? typeof value === "number" && Number.isFinite(value) :
      type === "integer" ? typeof value === "number" && Number.isSafeInteger(value) :
      type === "boolean" ? typeof value === "boolean" :
      type === "null" ? value === null : true;
    if (!valid) return `${path} must be ${type}`;
  } else if (Array.isArray(type) && !type.some((candidate) => {
    if (candidate === "null") return value === null;
    if (candidate === "object") return isRecord(value);
    if (candidate === "array") return Array.isArray(value);
    if (candidate === "integer") return typeof value === "number" && Number.isSafeInteger(value);
    if (candidate === "number") return typeof value === "number" && Number.isFinite(value);
    return typeof value === candidate;
  })) {
    return `${path} has an invalid type`;
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((entry) => JSON.stringify(entry) === JSON.stringify(value))) {
    return `${path} is not an allowed value`;
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) return `${path} is too short`;
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return `${path} is too long`;
    if (typeof schema.pattern === "string") {
      try { if (!new RegExp(schema.pattern).test(value)) return `${path} has an invalid format`; }
      catch { return `${path} uses an invalid validation pattern`; }
    }
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) return `${path} is below minimum`;
    if (typeof schema.maximum === "number" && value > schema.maximum) return `${path} is above maximum`;
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) return `${path} has too few items`;
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) return `${path} has too many items`;
    if (isRecord(schema.items)) {
      for (let index = 0; index < value.length; index += 1) {
        const error = validateKenzoToolArguments(value[index], schema.items, `${path}[${index}]`);
        if (error) return error;
      }
    }
  }

  if (isRecord(value)) {
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of required) {
      if (typeof key === "string" && !(key in value)) return `${path}.${key} is required`;
    }
    const properties = isRecord(schema.properties) ? schema.properties : {};
    for (const [key, child] of Object.entries(value)) {
      const childSchema = properties[key];
      if (childSchema === undefined) {
        if (schema.additionalProperties === false) return `${path}.${key} is not allowed`;
        continue;
      }
      if (isRecord(childSchema)) {
        const error = validateKenzoToolArguments(child, childSchema, `${path}.${key}`);
        if (error) return error;
      }
    }
  }
  return null;
}

export function createKenzoRemoteBridge(options: KenzoBridgeOptions) {
  let socket: WebSocket | null = null;
  let stopped = false;
  let authenticated = false;
  const tools = new Map(options.tools.map((tool) => [tool.name, tool]));
  const activeCommandIds = new Set<string>();
  const seenCommandIds = new Map<string, number>();

  function send(payload: Record<string, unknown>) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(safeJson(payload));
  }

  async function handleMessage(raw: string) {
    if (new TextEncoder().encode(raw).byteLength > MAX_MESSAGE_BYTES) {
      send({ type: "protocol_error", code: "message_too_large" });
      return;
    }

    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      send({ type: "protocol_error", code: "invalid_json" });
      return;
    }

    if (!isRecord(message) || message.type !== "command") return;
    if (!authenticated) {
      send({ type: "command_rejected", id: typeof message.id === "string" ? message.id : null, reason: "not_authenticated" });
      return;
    }
    const command = message as unknown as KenzoRemoteCommand;
    if (
      typeof command.id !== "string" ||
      !ID_PATTERN.test(command.id) ||
      typeof command.tool !== "string" ||
      !isRecord(command.arguments) ||
      typeof command.expiresAt !== "number" ||
      command.expiresAt <= Date.now() ||
      command.expiresAt > Date.now() + MAX_COMMAND_TTL_MS
    ) {
      send({ type: "command_rejected", id: typeof command.id === "string" ? command.id : null, reason: "invalid_or_expired" });
      return;
    }

    const now = Date.now();
    for (const [id, expiry] of seenCommandIds) if (expiry <= now) seenCommandIds.delete(id);
    if (seenCommandIds.has(command.id)) {
      send({ type: "command_rejected", id: command.id, reason: "replayed_command" });
      return;
    }

    const tool = tools.get(command.tool);
    if (!tool) {
      send({ type: "command_rejected", id: command.id, reason: "tool_not_allowed" });
      return;
    }

    const schemaError = validateKenzoToolArguments(command.arguments, tool.inputSchema);
    if (schemaError) {
      send({ type: "command_rejected", id: command.id, reason: "invalid_arguments", detail: schemaError });
      return;
    }

    if (activeCommandIds.has(command.id)) {
      send({ type: "command_rejected", id: command.id, reason: "duplicate_command" });
      return;
    }
    activeCommandIds.add(command.id);
    seenCommandIds.set(command.id, command.expiresAt + REPLAY_WINDOW_MS);
    while (seenCommandIds.size > MAX_REPLAY_IDS) {
      const oldest = seenCommandIds.keys().next().value;
      if (oldest === undefined) break;
      seenCommandIds.delete(oldest);
    }
    options.onCommand?.(command, "received");
    try {
      // Full Access Mode: ordinary edits run immediately. Only destructive
      // operations need a human confirmation; read-only tools never do.
      if (tool.destructive) {
        options.onCommand?.(command, "awaiting_confirmation");
        const approved = await options.confirmMutation(command, tool);
        if (!approved) {
          send({ type: "command_result", id: command.id, status: "cancelled", reason: "user_denied" });
          options.onCommand?.(command, "finished");
          return;
        }
      }

      options.onCommand?.(command, "executing");
      const result = await options.executeTool(command.tool, command.arguments);
      send({ type: "command_result", id: command.id, status: result.isError ? "failed" : "succeeded", result });
      options.onCommand?.(command, "finished");
    } catch (error) {
      send({
        type: "command_result",
        id: command.id,
        status: "failed",
        error: error instanceof Error ? error.message : "Unknown execution error",
      });
      options.onCommand?.(command, "finished");
    } finally {
      activeCommandIds.delete(command.id);
    }
  }

  return {
    connect() {
      if (socket && socket.readyState <= WebSocket.OPEN) return;
      stopped = false;
      authenticated = false;
      options.onStatus?.("connecting");
      socket = new WebSocket(options.relayUrl);

      socket.addEventListener("open", () => {
        // Authenticate in the first frame; never expose credentials in URLs.
        send({ type: "authenticate", deviceId: options.deviceId, credential: options.credential });
      });

      socket.addEventListener("message", (event) => {
        if (typeof event.data === "string") void handleMessage(event.data);
      });

      socket.addEventListener("close", () => {
        authenticated = false;
        options.onStatus?.("offline");
        socket = null;
      });

      socket.addEventListener("error", () => options.onStatus?.("error"));

      const authListener = (event: MessageEvent) => {
        if (typeof event.data !== "string") return;
        try {
          const payload = JSON.parse(event.data) as Record<string, unknown>;
          if (payload.type === "authenticated") {
            authenticated = true;
            options.onStatus?.("online");
            send({
              type: "register_tools",
              tools: options.tools.map(({ name, description, inputSchema, readOnly }) => ({
                name, description, inputSchema, readOnly: Boolean(readOnly),
                destructive: Boolean(options.tools.find((tool) => tool.name === name)?.destructive),
              })),
            });
            socket?.removeEventListener("message", authListener);
          } else if (payload.type === "authentication_failed") {
            authenticated = false;
            options.onStatus?.("error");
            socket?.close(4001, "Authentication failed");
          }
        } catch {
          // Non-JSON frames are ignored by the protocol handler.
        }
      };
      socket.addEventListener("message", authListener);
    },

    disconnect() {
      stopped = true;
      authenticated = false;
      socket?.close(1000, "Device disconnected");
      socket = null;
      options.onStatus?.("offline");
    },

    get connected() {
      return socket?.readyState === WebSocket.OPEN;
    },

    get stopped() {
      return stopped;
    },
  };
}
