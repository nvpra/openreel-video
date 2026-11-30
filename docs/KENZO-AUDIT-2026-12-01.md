# Kenzo / OpenReel Audit — 2026-12-01

Repository: `nvpra/openreel-video`  
Branch: `main`  
Audited commit: `d3aaf3bf2b3685e41ba6e8d5b00a0bb554eacfb8`  
Scope: static repository review, latest CI run (#64), preceding failed CI runs (#60 and #59), workflow configuration, documented limitations, Android offline-check script, and Kenzo relay source.  
**Important:** This is an inventory only. No product code was changed as part of this audit.

## A. Confirmed release blockers

### A1. Timeline scrubbing is too slow with 1,000 clips
- Latest CI #64 fails E2E test `timeline-perf` on GPU.
- Latest measured scrub p95 frame interval: **116.66 ms**, against the test budget of **less than 68 ms**.
- Scrub with selected clips: p95 **100 ms**, maximum **116.66 ms**; 229/240 measured intervals exceeded 50 ms.
- Plain scroll passed in this run (p95 about 50 ms); selected scroll p95 about 66.66 ms.
- Previous runs show this is recurring: #60 recorded scrub p95 about **133.33–150 ms** and scroll p95 **83.33 ms**.
- Relevant E2E job: https://github.com/nvpra/openreel-video/actions/runs/46284105374
- Status: **CONFIRMED / BLOCKER**. Existing playhead-render optimization helped some paths but did not bring scrubbing under budget.

### A2. White Balance Tungsten preset poster never appears
- E2E test: `white balance and LUT cards render on top of the clip's current grade`.
- Poster wait times out after **45 seconds** for “Apply Tungsten white balance”.
- Reproduced on software fallback in CI #60 and on GPU in CI #64; #64 retry also failed.
- Relevant files: `apps/web/src/components/editor/panels/effect-previews/EffectPreviewRuntime.tsx`, `preview-engine.ts`, `effect-renderer.ts`, `ColorGradingSection.tsx`, `WhiteBalancePresets.tsx`, and `apps/web/e2e/looks-luts-lib.ts`.
- Status: **CONFIRMED / BLOCKER**. Root cause is not yet proven; do not assume it is only a flaky test.

## B. CI and test health

Latest run #64:
- Build: **PASS**
- Test & Lint: **PASS**
- Perf smoke (bundle budgets + render counts): **PASS**
- Unit tests: **3,593 passed, 7 skipped** across 559 test files
- E2E: **FAIL** — two shards failed (#2 timeline performance, #9 Tungsten poster); one shard was cancelled after failure handling.
- Overall workflow: **FAIL**
- Run: https://github.com/nvpra/openreel-video/actions/runs/46284105374

Previous run #60:
- Build, Test & Lint, and Perf smoke passed.
- E2E repeatedly failed on Tungsten poster and timeline performance.
- Run: https://github.com/nvpra/openreel-video/actions/runs/46243897504

Previous run #59:
- E2E timeline performance failed again (scrub p95 around 150 ms).
- Run: https://github.com/nvpra/openreel-video/actions/runs/46231352952

No open GitHub issues were found in this repository at audit time. The latest failed tests therefore were not already tracked as open issues.

## C. Warnings and suspicious test output (not yet confirmed as product bugs)

1. Vitest logs repeated `Invalid URL: /effect-previews/sample-scene.jpg` from template thumbnail rendering in the test environment. Tests still passed. Verify whether this is only a jsdom base-URL limitation or a real browser path issue.
2. Vitest logs `HTMLMediaElement.prototype.load` not implemented. This is commonly a jsdom limitation; verify the affected test does not silently skip meaningful behavior.
3. A color-grading test logs `Failed to persist color grading: Track containing clip graded is locked`. The test passed; confirm this is an expected negative-path test.
4. Dependency/runtime warnings include deprecated Node `punycode`, deprecated `url.parse()`, and GitHub Actions actions still declaring Node 20 while the runner forces Node 24. These are maintenance warnings, not current CI blockers.
5. Vite reports a large editor chunk warning; bundle-budget smoke passes, so this is a follow-up optimization rather than a proven budget failure.

## D. Product readiness gaps relevant to Kenzo

1. **ChatGPT-to-editor control is not yet production-ready.** The repository contains the Kenzo relay Worker and pairing UI, but the relay has not been deployed and the full external ChatGPT/MCP-to-device workflow has not been proven end to end. CI only syntax-checks `apps/web/relay/worker.mjs`; it does not run a deployed pairing/command integration test.
2. **Android verification is incomplete.** A mobile-offline validation script exists, but the current CI workflow does not build the Android application or run Android UI/instrumentation tests. Android phone usability and timeline touch performance remain unverified by this CI.
3. **AI setup differs from the requested no-key workflow.** The repository's standard AI guide describes BYOK (OpenAI/Anthropic/compatible endpoint) and says the key is session-only. Kenzo relay is a separate integration path; it must be completed and tested to meet the intended ChatGPT-controlled workflow without asking the user for a provider API key.
4. **No production deployment is performed by the current CI workflow.** It validates and builds the web app; it does not publish the web app or deploy the Kenzo relay.

## E. Existing documented limitations to keep visible

The repository's `docs/known-limitations.md` already records additional gaps, including:
- Real-time collaboration is experimental/deferred; its E2E fails and nothing is deployed.
- Some interchange formats and transition mappings have not been opened and validated in Premiere Pro, Resolve, Avid, or Final Cut.
- The Program monitor does not render effects on titles and shapes even though export does; some preview/export blur behavior differs.
- Heavy 4K layered projects can reach roughly 3.7–4.0 GB total memory in a documented scenario; the internal renderer allocation is not fully attributed.
- Some HDR export paths are covered by conversion/tagging tests but not a complete real 10-bit encode in the documented environment.
- ProRes web preview uses a proxy because Chromium cannot decode ProRes directly; some source/reopen/native-decode cases remain limited.
- Windows/Linux and browsers other than Chrome have less end-to-end performance/feature qualification for several advanced paths.
- Proprietary camera RAW formats are not decoded by the web app; conversion to DNG is required for web use.

These are documented product limitations, not all newly discovered defects. See: https://github.com/nvpra/openreel-video/blob/main/docs/known-limitations.md

## F. Already completed work — do not redo

- Timeline playhead DOM update outside the React render cycle: commit `c8bde397`.
- Allocation-free boolean selector for split eligibility: commit `f240593`.
- Avoid full timeline rerenders while scrubbing: commit `b333e6e`.
- Split eligibility selector coverage: commit `05ef1c7`.
- Corrected split-test boundary fixture: commit `d3aaf3b`.

## G. Recommended investigation order (no fixes applied yet)

1. Diagnose timeline scrub cost with 1,000 clips, including selected and unselected states; profile which subscribers/components still update per playhead tick.
2. Trace the Tungsten poster request from preset selection through preview queue, grading render, and poster completion; determine whether it is a render hang, queue starvation, or state/retarget lock.
3. Re-run the two failing E2E cases independently in GPU and software-fallback modes after root-cause evidence is collected.
4. Verify the template-thumbnail URL and media-load warnings in a real browser before classifying them as defects.
5. Add an Android build/UI validation path and a deployed Kenzo relay integration check before calling the Android + ChatGPT workflow ready.
6. Keep the existing documented product limitations separate from regressions and prioritize them with the user.

**Audit status:** Initial audit recorded. No fixes applied from this audit. Items A1 and A2 remain open and must not be marked complete until their E2E tests pass.


## H. Deeper source-level audit — 2026-12-01

This addendum records source facts from the current default branch. It does not apply fixes.

### H1. Kenzo relay security and protocol

Reviewed `apps/web/relay/worker.mjs` through the Worker and Durable Object handlers.

**Positive controls confirmed in source**
- Pairing creates separate 32-byte random device and controller credentials and stores SHA-256 digests rather than raw credentials.
- Controller MCP requests require a Bearer credential and use a constant-time string comparison on the digest.
- Pairing endpoint checks an explicit origin allowlist when an Origin header is present.
- Pairing attempts are limited to five per client IP per ten-minute window through the Durable Object rate limiter.
- HTTP JSON body is bounded to 64 KiB; individual tool arguments are bounded to 48 KiB.
- WebSocket frames are bounded to 64 KiB; authenticated sockets are assigned device/controller roles, and a newer socket replaces the previous socket of the same role.
- Tool execution is limited to four pending calls and each command expires after 55 seconds on the relay side.

**Security / reliability gaps requiring follow-up**
1. WebSocket authentication attempts are not visibly rate-limited in this Worker source. The pairing endpoint is rate-limited, but repeated invalid credential attempts against a known room ID can reach the WebSocket authentication handler. Room IDs are UUIDs, which makes blind discovery difficult, but this is still a missing defense-in-depth control.
2. The MCP `tools/call` path checks that a tool name exists and that arguments are an object, but does not validate arguments against the tool's advertised JSON schema before forwarding them to the device. The device must be treated as the final enforcement boundary; that client-side validation has not yet been independently verified.
3. `register_tools` stores up to 200 entries but does not validate each tool name, description, input schema, or aggregate serialized manifest size before storage and forwarding. This is authenticated device input, not unauthenticated input, but malformed or oversized manifests could affect reliability.
4. The Worker does not visibly validate JSON-RPC request ID shape or enforce a schema for all JSON-RPC methods. Invalid or unusual IDs should be tested for protocol correctness.
5. The relay's `pendingCalls` map is in-memory on the Durable Object instance. A DO restart can lose pending promises while the controller request is waiting; the controller may time out even though the device received a command. This is a reliability risk, not evidence of command duplication.
6. There is no visible controller credential rotation/revocation endpoint in this file. Re-pairing creates a new room/ID; the UI's recovery and revocation story needs end-to-end verification.
7. The allowlist/CORS behavior is explicitly applied to `/v1/pair`; MCP and WebSocket routes rely on bearer/device credentials rather than browser-origin enforcement. This is not by itself an authentication bypass, but browser-origin and credential-leak scenarios need security tests.

**Status:** No confirmed unauthenticated remote command execution was found in the reviewed source. The above are concrete hardening and verification gaps. Do not call the relay production-secure until schema validation, credential lifecycle, and deployed integration tests are verified.

### H2. Timeline performance source trace

- The E2E benchmark seeds 1,000 video clips plus a matching 1,000-clip audio track, then calls the real timeline store's `seekTo()` once per animation frame for 240 frames. It repeats after selecting all clips.
- The test checks frame interval p95 against 34 ms locally / 68 ms in CI (CI factor 2), and separately checks long tasks.
- The benchmark can emit CDP CPU profiles and Chrome traces only when `PERF_PROFILE_DIR` / `PERF_TRACE_DIR` are configured. The reported CI result establishes the performance regression, but the source review alone does not identify the hottest React subscriber/component.
- The timeline store's seek/scrub actions update `playheadPosition` in Zustand. This is expected to notify subscribers; the unresolved question is which mounted components still do expensive work on every update.
- Existing preview controller explicitly holds effect-preview queue work during playhead changes and releases/re-targets after a 300 ms debounce, so effect-card rendering is intended not to compete with active scrubbing. This does not prove it is unrelated to the remaining slowdown.

**Status:** Performance defect remains confirmed; root cause remains unproven. A profile captured from the failing CI run (or a reproducible local trace) is needed before attributing it to a particular component.

### H3. Tungsten preview source trace

- Each visible look card requests a poster through `EffectPreviewEngine.renderPoster()`.
- Poster work enters a priority queue with a single concurrent poster slot and waits for an idle period before starting.
- The queue prioritizes hover work over poster work. The E2E helper deliberately moves the pointer away and only accepts a canvas marked `poster`, reducing (but not eliminating) hover interference.
- The preview controller holds the queue on playhead movement/playback and schedules a retarget after the playhead settles. The card effect marks its canvas `loading` before requesting a poster.
- The Tungsten preset definition is derived from current grading and clip effects; its identity includes the grade/effect signatures. That makes stale definition/source state one possible investigation area, but no source evidence yet proves a signature mismatch.
- The renderer's general effect path catches render errors and returns a copy of the source frame; the look path applies effects and then grading. Therefore a visible poster timeout may be caused before/around queue completion, source-window decode, generation invalidation, or card state—not necessarily a shader exception.

**Status:** Pipeline has multiple asynchronous cancellation/queue/source boundaries. No single root cause can responsibly be claimed from static inspection. Capture engine queue stats, generation/source keys, poster failure state, and card def identity during a failing run.

### H4. Mobile and build validation boundaries

- Root scripts include `check:mobile-offline`, but that script is a source-policy scan (network permissions, URL/client APIs, cloud job references, bundled LUT hashes). It is not an Android Gradle build, APK launch, emulator test, or touch-interaction test.
- Web package scripts expose build, unit tests, lint, Playwright E2E, soak, and memory-gate commands. Root CI's successful web build therefore does not prove Android app buildability or Android editor behavior.
- Android INTERNET permission is allowed by the offline check only for an explicit user-confirmed on-device caption-model download path. The checker rejects common HTTP clients and URL/network calls in the app's main source tree.
- The check scans Android/iOS source files but does not establish runtime network isolation or validate every transitive dependency.

**Status:** Android release readiness remains unverified. Add Gradle build + emulator/device smoke tests and touch-specific performance checks before claiming mobile qualification.

## I. Audit conclusion after deeper review

The audit is more complete at the source level, but it is **not a clean bill of health**:
- Two repeatable E2E blockers remain: 1,000-clip scrubbing and Tungsten poster rendering.
- Kenzo relay has meaningful baseline controls, but command-schema validation, WebSocket auth throttling, credential lifecycle, and restart behavior need targeted tests/hardening.
- Android source-policy validation exists, but no Android build or runtime UI qualification is evidenced by the current CI.
- The exact root causes of both E2E blockers remain unproven without diagnostic traces from failing runs.

**No product code was changed.** This audit report is the only intended repository change. The audit should be considered source-review complete for the inspected areas, not a complete verification of every feature or a security certification.
