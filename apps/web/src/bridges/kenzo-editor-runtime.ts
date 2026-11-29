/**
 * Connect the authenticated Kenzo device bridge to OpenReel's real editing
 * host and authoritative tool registry. No AI provider or API key is used.
 */

import {
  executeTool,
  isDestructive,
  listTools,
  type EditingHost,
} from "@openreel/agent";
import {
  createKenzoRemoteBridge,
  type KenzoRemoteCommand,
  type KenzoToolDefinition,
} from "./kenzo-remote-command-bridge";

export type KenzoEditorRuntimeOptions = {
  relayUrl: string;
  deviceId: string;
  deviceCredential: string;
  host: EditingHost;
  confirmDestructiveAction: (
    command: KenzoRemoteCommand,
    tool: KenzoToolDefinition,
  ) => Promise<boolean>;
  onStatus?: (status: "connecting" | "online" | "offline" | "error") => void;
  onCommand?: Parameters<typeof createKenzoRemoteBridge>[0]["onCommand"];
  /** Serialize edits with local chat and other editor transactions when provided. */
  runExclusive?: <T>(fn: () => Promise<T>) => Promise<T>;
};

/**
 * Creates the device-side runtime. The supplied host must be the live editor
 * host backed by the app's project store; a headless/test host will not mutate
 * the user's visible timeline.
 */
export function createKenzoEditorRuntime(options: KenzoEditorRuntimeOptions) {
  const registeredTools: KenzoToolDefinition[] = listTools().map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    readOnly: tool.readOnly,
    destructive: tool.destructive || isDestructive(tool.name),
  }));

  const bridge = createKenzoRemoteBridge({
    relayUrl: options.relayUrl,
    deviceId: options.deviceId,
    credential: options.deviceCredential,
    tools: registeredTools,
    confirmMutation: options.confirmDestructiveAction,
    onStatus: options.onStatus,
    onCommand: options.onCommand,
    executeTool: async (name, args) => {
      const execute = () => executeTool(name, args, options.host);
      const result = options.runExclusive
        ? await options.runExclusive(execute)
        : await execute();
      return {
        content: [{ type: "text", text: result.summary }],
        isError: !result.ok,
      };
    },
  });

  return {
    connect: () => bridge.connect(),
    disconnect: () => bridge.disconnect(),
    get connected() {
      return bridge.connected;
    },
    get registeredToolCount() {
      return registeredTools.length;
    },
    get toolNames() {
      return registeredTools.map((tool) => tool.name);
    },
  };
}
