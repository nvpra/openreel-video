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
