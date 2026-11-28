# Kenzo AI Video Editor — ChatGPT Control Bridge

## Product constraints

- ChatGPT is the reasoning and instruction layer.
- Kenzo is the editing runtime and owns the project/timeline state.
- No user-supplied AI API key.
- No local LLM or downloaded AI model.
- Do not call a model provider from the editor.
- Editing commands must use the existing OpenReel agent tool registry and LiveEditorHost so edits remain undoable.

## Important platform boundary

The existing desktop MCP server binds to `127.0.0.1` and uses a random bearer token. It is intentionally a trusted-local integration for desktop MCP clients. A ChatGPT mobile session cannot reach the Android phone's loopback address, and an Android PWA cannot expose a durable public MCP endpoint by itself.

Therefore, do not label the existing desktop MCP endpoint as a working Android-to-ChatGPT connection. The Android flow needs a separately deployed, authenticated remote MCP relay/connector. The relay must not contain an AI model or call an AI provider.

## Target architecture

```
ChatGPT (connected MCP client)
        |
        | authenticated MCP over HTTPS
        v
Kenzo relay (thin command transport; no AI)
        |
        | outbound authenticated WebSocket
        v
Kenzo Android app (paired device)
        |
        | validate + preview + execute
        v
OpenReel agent tool registry -> LiveEditorHost -> timeline
```

The relay only transports tool discovery, validated tool calls, results, and device presence. It must never interpret natural language or invoke an LLM.

## Pairing and safety requirements

1. Pairing is initiated inside Kenzo. Display a one-time pairing code; never place a permanent secret in a URL or source file.
2. Exchange the code for a revocable, device-scoped credential over HTTPS.
3. Store credentials using platform secure storage where available; do not log them.
4. Use WSS for the app's outbound connection. Do not expose a raw unauthenticated editor endpoint.
5. Validate every command against the existing tool registry and its argument schema.
6. Keep destructive and expensive operations behind an explicit in-app confirmation. Never enable blanket auto-approval by default.
7. Return a command ID, execution state, and structured result. Support cancellation and undo where the underlying tool supports them.
8. Apply rate limits, request-size limits, expiry, replay protection, and per-device revocation.
9. The app must show which ChatGPT-connected client issued a command and what will change before execution.

## MCP surface

The remote connector should expose only the editor tools that are safe and supported on Android. It should implement the standard MCP lifecycle and these methods:

- `initialize`
- `tools/list`
- `tools/call`

Tool definitions and execution must be sourced from `@openreel/agent`; do not maintain a second, divergent editing command registry.

## Command lifecycle

```
received -> validated -> awaiting_user_confirmation -> executing -> succeeded | failed | cancelled
```

Read-only tools may execute immediately after authentication and validation. Timeline mutations should create one undoable history group through the existing LiveEditorHost action path.

## Android acceptance criteria

- A user can pair Kenzo with the remote MCP connector without entering an AI API key.
- The app does not download or run an LLM.
- ChatGPT can list the supported editing tools while Kenzo is online.
- A timeline edit from ChatGPT appears in the open project and preview.
- Destructive/export actions require in-app confirmation.
- Disconnecting or revoking the paired device immediately prevents further commands.
- No editing command is reported as successful until Kenzo returns a successful execution result.

## Delivery sequence

1. Implement and test the authenticated relay protocol.
2. Add Android app pairing, outbound WSS, and command inbox.
3. Connect inbox calls to the existing agent registry and LiveEditorHost.
4. Add an MCP server endpoint to the relay for ChatGPT connector access.
5. Run unit, integration, and Android device tests before declaring direct control ready.

## Current status

This file is an implementation contract, not a claim that the relay, ChatGPT connector, or Android pairing is already deployed. The existing desktop MCP server is local-only and is not sufficient for ChatGPT mobile to control the Android PWA.

## Remote MCP endpoint (implemented, not yet deployed)

The relay Worker now exposes a stateless Streamable-HTTP-style JSON-RPC endpoint per paired device:

`POST https://<relay-host>/v1/mcp/<deviceId>`

Authenticate with the one-time controller credential:

`Authorization: Bearer <controllerCredential>`

Supported MCP methods:
- `initialize`
- `notifications/initialized`
- `ping`
- `tools/list`
- `tools/call`

`tools/list` returns the latest tool manifest registered by the live editor. `tools/call` forwards a command to the paired device, waits for its execution result (up to 55 seconds), and returns an MCP tool result. If the device is offline, the tool call fails rather than reporting success.

To connect a ChatGPT custom MCP connector after deployment, use the per-device endpoint URL and configure bearer-token authentication with the controller credential. Never paste the device credential into the connector. The connector must be configured by the account owner; this repository cannot create that ChatGPT connection on the user's behalf.

The endpoint and UI are code-complete groundwork only. Before public deployment, add and test pairing rate limits, credential revocation/rotation, constant-time credential verification, and operational monitoring. Keep the relay limited to command metadata and results; media files stay on-device.
