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

export function createKenzoRemoteBridge(options: KenzoBridgeOptions) {
  let socket: WebSocket | null = null;
  let stopped = false;
  let authenticated = false;
  const tools = new Map(options.tools.map((tool) => [tool.name, tool]));
  const activeCommandIds = new Set<string>();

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
      command.expiresAt <= Date.now()
    ) {
      send({ type: "command_rejected", id: typeof command.id === "string" ? command.id : null, reason: "invalid_or_expired" });
      return;
    }

    const tool = tools.get(command.tool);
    if (!tool) {
      send({ type: "command_rejected", id: command.id, reason: "tool_not_allowed" });
      return;
    }

    if (activeCommandIds.has(command.id)) {
      send({ type: "command_rejected", id: command.id, reason: "duplicate_command" });
      return;
    }
    activeCommandIds.add(command.id);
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
