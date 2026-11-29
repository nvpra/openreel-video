/**
 * Production adapter for Kenzo inside the active OpenReel web editor.
 * Reuses the shared LiveEditorHost so remote edits affect the visible project
 * and its normal undo history. Pairing credentials remain in caller memory.
 */
import { getLiveEditorHost, runExclusive } from "./host-singleton";
import { createKenzoEditorRuntime, type KenzoEditorRuntimeOptions } from "../../bridges/kenzo-editor-runtime";
import type { KenzoRemoteCommand, KenzoToolDefinition } from "../../bridges/kenzo-remote-command-bridge";

export type KenzoLiveRuntimeOptions = Omit<KenzoEditorRuntimeOptions, "host" | "confirmDestructiveAction"> & {
  confirmDestructiveAction: (command: KenzoRemoteCommand, tool: KenzoToolDefinition) => Promise<boolean>;
};

/** Builds the remote runtime against the real editor host singleton. */
export function createKenzoLiveEditorRuntime(options: KenzoLiveRuntimeOptions) {
  return createKenzoEditorRuntime({
    ...options,
    host: getLiveEditorHost(),
    runExclusive,
    confirmDestructiveAction: options.confirmDestructiveAction,
  });
}

/** Starts the runtime and returns an idempotent cleanup function. */
export function startKenzoLiveEditorRuntime(options: KenzoLiveRuntimeOptions): () => void {
  const runtime = createKenzoLiveEditorRuntime(options);
  void runtime.connect();
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    runtime.disconnect();
  };
}
