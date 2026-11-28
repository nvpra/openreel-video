# Kenzo AI Video Editor — Android build plan

## Product direction

Turn this OpenReel-based editor into **Kenzo AI Video Editor**, an Android-first video editor whose timeline can be changed by natural-language instructions.

The existing OpenReel core is the editing engine. Do not rebuild its timeline, renderer, or export pipeline from scratch.

## Existing foundation

- Multi-track video/audio/image/text timeline and real-time preview.
- Clip trim, split, move, transitions, effects, transforms, speed, audio mixing, subtitles, keyframes and export.
- Built-in AI Editor and tool-calling agent that can perform project-backed edits.
- Bring-your-own-key support for OpenAI, Anthropic and OpenAI-compatible tool-calling models.
- PWA manifest and service-worker foundation for installation from Android Chrome.
- MIT-licensed upstream project; retain required copyright and license notices.

## Android-first milestones

### M1 — Installable Android experience
- Keep the editor installable as a PWA from Chrome.
- Verify landscape editor layout, safe areas, touch targets, file import, playback and export on real Android devices.
- Add a clear first-run guide for installing the app and opening a project.

### M2 — Touch timeline
- Verify drag, trim handles, pinch zoom, horizontal scrolling, track selection and context actions on touch screens.
- Make the preview and timeline usable on smaller displays without hiding essential editing controls.

### M3 — Kenzo AI Editor
- Localize the AI Editor onboarding and common examples in Indonesian.
- Preserve the existing confirmation gate, dry-run, undo-this-turn and stop controls.
- Support user-provided model credentials only; never embed a shared API key in the app.
- Prefer local/offline editing operations; network access is only for a provider the user configures.

### M4 — Android packaging
- Evaluate a native Android wrapper only after PWA behavior is verified.
- Test media picker permissions, storage access, WebCodecs/WebGPU support, backgrounding and export memory limits on target devices.
- Do not claim native APK readiness until a reproducible Android build and device test pass.

## First-run AI setup

1. Open Settings → AI.
2. Select OpenAI or an OpenAI-compatible provider.
3. Enter the user's own API key and a tool-calling model.
4. Open or create a project and choose AI Editor.
5. Start with a safe instruction such as: "Potong klip pertama menjadi 5 detik dan tambahkan judul di awal."
6. Review the proposed edit; keep confirmation enabled until the user trusts the workflow.

## Release acceptance checklist

- [ ] Production web build passes typecheck and build.
- [ ] PWA installs from Android Chrome and launches standalone.
- [ ] User can import a local video and audio file.
- [ ] Touch controls can trim and move clips on multiple tracks.
- [ ] AI Editor applies a requested edit to the actual timeline.
- [ ] Undo restores the previous timeline.
- [ ] Export completes on the target Android device.
- [ ] No embedded API keys or undisclosed uploads.
