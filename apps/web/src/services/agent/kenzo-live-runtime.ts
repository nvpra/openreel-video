/**
 * Production adapter for Kenzo inside the active OpenReel web editor.
 *
 * This deliberately reuses the editor's shared LiveEditorHost singleton so
 * remote edits use the same project store and undo history as the visible UI.
 * The Android pairing screen supplies credentials after pairing; credentials
 * are kept by the caller and are never written to browser storage here.
 */
import { getLiveEditorHost, runExclusive } from "./host-singleton";
import {
  createKenzoEditorRuntime,
  type KenzoEditorRuntimeOptions,
} from "../../bridges/kenzo-editor-runtime";
import type { KenzoRemoteCommand, KenzoToolDefinition } from "../../bridges/kenzo-remote-command-bridge";

export type KenzoLiveRuntimeOptions = Omit<
  KenzoEditorRuntimeOptions,
  "host" | "confirmDestructiveAction"
> & {
  confirmDestructiveAction: (
    command: KenzoRemoteCommand,
    tool: KenzoToolDefinition,
  ) => Promise<boolean>;
};

/**
 * Creates a Kenzo runtime attached to the same live host used by editor chat
 * and desktop MCP. Command execution is serialized with other agent edits.
 */
export function createKenzoLiveEditorRuntime(options: KenzoLiveRuntimeOptions) {
  return createKenzoEditorRuntime({
    ...options,
    host: getLiveEditorHost(),
    confirmDestructiveAction: options.confirmDestructiveAction,
    onCommand: async (command) => {
      if (options.onCommand) await options.onCommand(command);
    },
  });
}

/** Starts the runtime and returns an idempotent cleanup function. */
export function startKenzoLiveEditorRuntime(options: KenzoLiveRuntimeOptions): () => void {
  const runtime = createKenzoLiveEditorRuntime({
    ...options,
    onCommand: async (command) => {
      // Runtime's command callback is observational; actual tool execution is
      // serialized by the bridge's executor below.
      if (options.onCommand) await options.onCommand(command);
    },
  });
  void runtime.connect();
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    runtime.disconnect();
  };
}
