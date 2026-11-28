# Kenzo Relay Deployment

This deploys the command-only relay. It does not deploy the editor, create a ChatGPT connector, or package an Android APK.

## Prerequisites

- A Cloudflare account with Workers and Durable Objects enabled.
- Node.js and pnpm installed.
- Access to this repository.

## Deploy

From the repository root:

```bash
pnpm install
pnpm exec wrangler login
pnpm exec wrangler deploy --config apps/web/relay/wrangler.toml
```

Wrangler will create or update the `kenzo-relay` Worker and its SQLite-backed Durable Object namespace according to the migration in `wrangler.toml`. Review the proposed resource changes before confirming deployment.

After deployment, verify:

```bash
curl https://<your-worker-domain>/health
```

Expected response:

```json
{"service":"kenzo-relay","status":"ok"}
```

## Pair a device

1. Open the Kenzo editor and choose **Kenzo Remote**.
2. Enter the deployed Worker base URL, for example `https://kenzo-relay.<account>.workers.dev`.
3. Create pairing and keep the controller credential private.
4. The panel displays the per-device MCP URL: `https://<worker>/v1/mcp/<deviceId>`.

## Connect ChatGPT

Create a custom MCP connector in ChatGPT using the MCP URL shown in Kenzo. Configure bearer-token authentication with the **controller credential** only. Never use the device credential as the MCP token. The exact connector setup UI depends on the ChatGPT account and workspace controls available to the user.

## Security and operational notes

- Pairing credentials currently expire after 24 hours. Re-pair after expiry.
- Pair creation is rate-limited to five attempts per client IP per ten minutes.
- Do not publish the controller credential or include it in screenshots.
- The relay forwards tool metadata and command results; media/project files remain on the device.
- Destructive actions still require confirmation in the Kenzo app.
- The current relay has bounded request sizes and command concurrency, but it is not yet production-hardened: credential revocation/rotation, durable audit logs, and external monitoring remain outstanding.
- Restrict Worker access and review Cloudflare logs. Do not deploy publicly for sensitive projects until the remaining security work and device tests are complete.
