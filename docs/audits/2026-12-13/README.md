# Teleprompt desktop · architecture and operator experience

**Historical baseline.** [See the implemented UI, verification and reassessment](IMPLEMENTATION.md).

13 December 2026 · Linux x64 · v1.1.1 · `14a5349` · [Architecture chart](../../architecture.mmd) · [Test and runtime observations](observations.txt)

**Keep the two-window design. Fix what happens when the operator presses a key, starts a read or changes pace. Then give live playback its own screen.** On a fresh profile, the overlay intercepted the click meant for Play. A custom shortcut left the clicker reporting success after registration failed. Vertical mirroring put the ending on screen at 0%. These failures can interrupt a live read even when the operator has configured the script correctly.

This is a review and design proposal. The application, saved preferences, source scripts and release artifacts are unchanged. Source locations below are relative to the repository root. The separate Android port is outside scope.

## What the operator should see

| Current controls | Proposed Run view |
| --- | --- |
| [![Current controls window with NASA transcript](before.png)](before.png) | [![Run view prioritizing the script, pacing and transport](run.png)](run.png) |
| [![Current minimum window, with settings and status below the fold](controls-560.png)](controls-560.png) | [![Compact concept with playback controls in view](compact.png)](compact.png) |

The left column shows actual Electron windows. The right column shows **static layout studies** drawn in a disposable Electron session using the same imported NASA transcript, real pacing values and existing controls. The menu, navigation and rearranged controls illustrate placement. Their interactions have not been implemented or user-tested. These are individual window captures. They do not show desktop stacking.

**Recommended layout**

- **Run** keeps the active file, read-only script, remaining time, pace mode, overlay visibility, clicker status and transport together. Put Play/Pause and Restart in a fixed bottom bar. Label the action Replay at the end. Keep Reload source beside the document name, away from playback. Use the actual configured accelerator in the shortcut hint.
- **Playlist** shows loaded scripts with the current selection. Let the operator open recent files from Open and distinguish duplicate filenames by parent folder. Show current and next cues beneath the list when present. The NASA captions have no cue markers, so there are no invented cues in the images.
- **Appearance** groups text, mirrors, eye-line, focus, background, banner and window behavior. **Shortcuts** groups key assignments, clicker and presentation setup. **Preferences** holds import, export, recovery and diagnostics. Show any failed registration beside its control immediately, including when settings are closed.
- **Compact mode** puts the playlist and setup in a keyboard-accessible menu. Preserve transport, speed, time and visibility at 560×360. Keep focus visible and return it to the menu button on close. Preserve the existing preview limit and disclose truncation. Keep errors visible without pushing Play off screen.
- **Overlay** stays quiet while reading. Keep a discoverable drag area and focusable mini controls. Provide an explicit way to reposition or recover the window from Controls. Preserve saved window placement. Avoid a first-run arrangement that covers the operator’s primary actions.

The current window devotes 280 px to the sidebar and renders the script in 13 px monospace. The nine panels share one scroll region. With the NASA file loaded, 445 px of 1,520 px of settings were visible at 1100×760, about 251 of 2,288 at [800×600](controls-800.png), and 32 of 2,288 at 560×360. At minimum size that region began below the viewport and the status row had 13 px for 47 px of content. The compact grid reserves at least 180 px for the library. A second issue is the 90 px label rule that wraps even short checkbox labels. See `src/renderer/src/controls/controls.css:26–29,273–295,352–355,566–584,846–866`, `Controls.tsx:344–473` and `src/main/windows.ts:118–127`.

The proposed wide view uses a 212 px library, 280 px pacing column and 20 px preview. The first adjustment to try is preview size, currently 13 px in `src/renderer/src/controls/controls.css:583`. Test long scripts and keyboard operation before settling the dimensions.

## Reproduced findings, in priority order

The priority and proposed behavior are recommendations. Each observation comes from the [runtime record](observations.txt) or linked images. Xvfb results apply to that display. A physical compositor or optical rig may differ.

### 1 · High · The overlay can intercept Play on first launch

**Confirmed on virtual X11.** Start with fresh settings and the NASA SRT. The controls window opened at (80, 80), 1100×760. The overlay opened at (100, 100), 900×600. A native pointer click at (401, 134), the center of Play, landed on the overlay. Playback stayed off. After hiding the overlay, the same click reached Controls and playback switched on. Direct renderer clicks alone miss this problem.

The defaults make the overlay visible and interactive. Both windows are independently clamped to the display. See `src/shared/defaults.ts:14–46` and `src/main/windows.ts:76–99,320–333,423–433`.

**Change and acceptance.** On first use, place the overlay clear of transport and Open. If there is no room, start with the overlay hidden and offer Show overlay beside Play. Respect existing saved bounds. On a fresh profile, verify the first physical click reaches the intended window on single and dual displays, then verify restored placement.

### 2 · High · Clicker can show “armed” while Page Down does something else

**Confirmed.** Assign Page Down to Play/Pause in Hotkeys, then arm the clicker. The main process reported PageDown failed, the footer still said “clicker armed” and there was no inline error. Page Down started playback instead of stepping 5%. After disarming and restarting, Page Down no longer started playback despite its assignment.

The shortcut editor checks duplicate custom keys. Fixed cue and clicker bindings are registered separately. Arming records success regardless of the registration results. Disarming unregisters both keys without tracking ownership. See `src/main/hotkeys.ts:29–42,56–85,134–146`, `src/main/ipc.ts:370–372,569–581`, `src/renderer/src/controls/HotkeysPanel.tsx:51–68` and `Controls.tsx:93,438–458`.

**Change and acceptance.** Validate reserved combinations centrally, including imported settings. Register the pair together, undo only newly acquired keys on partial failure and return the reason to Controls. Keep existing assignments intact. Verify each key advances exactly once when armed, a conflict leaves the clicker off, and disarm preserves earlier assignments. Exercise a second application holding a key on the target desktop.

### 3 · High · Vertical mirror reverses the reading order

**Confirmed.** At zero progress, [ordinary playback](start.png) shows the opening DC-8 sentence. [Mirror vertically](vertical.png) shows the final sea-ice sentence upside down. The full document is flipped around its own center while progress still traverses the original scroll range. See `src/renderer/src/overlay/Overlay.tsx:280–288,316–320`. The existing restart test checks a saved flag in `e2e/app.spec.ts:188`.

**Change and acceptance.** Scroll the document in reading order inside a viewport-sized mirrored layer. Keep controls outside it. Check first, middle and last visible words at the same progress for each mirror combination. Include the banner’s horizontal travel and verify an actual beam splitter before sign-off.

### 4 · High · Speed up can slow playback and an appearance change can undo a speed adjustment

**Confirmed.** With the NASA script and a target of 0:02, measured travel was 1,142 px. Effective speed was 571 px/s, the range input was at its maximum of 400, and Ctrl+Alt+Up reduced speed to 400. In a separate 0:05 run, the same shortcut increased 228.4 to 238.4. Turning off drop shadow restored 228.4. The duration target remained active.

The pacing service permits 1–2,000 px/s. Manual controls use 5–400. The slider clears the target, hotkeys retain it, and all preference changes reapply it. See `src/main/pacing.ts:31–53`, `src/main/hotkeys.ts:94–99`, `src/main/ipc.ts:473–483` and `src/renderer/src/controls/Controls.tsx:524–547`.

**Change and acceptance.** Use one speed adjustment command for keys and slider. Recommend that any manual intervention explicitly switches to Manual, matching the slider today. Show effective speed even outside the slider’s range. Never let Up reduce speed or Down increase it. Preserve valid saved targets, distinguish a limited rate from an achievable target and test the two sequences above after resize and preference changes.

### 5 · High · Hiding the overlay mid-read can skip text

**Confirmed on virtual X11.** During playback the last reported position stayed at 5.43% across a 2.1-second hide. Within 0.4 seconds of showing the overlay it reached 18.56%. Starting playback already hidden also left Controls reporting playback at 0% for the 1.5-second observation. The frame loop uses elapsed wall time between frames and the visibility handler only shows or hides the window. See `src/main/ipc.ts:275–280`, `src/main/hotkeys.ts:118–122` and `src/renderer/src/overlay/Overlay.tsx:335–359,511–533`.

**Recommended behavior.** Pause at the current position when hidden. Make the next command Show and resume. Continuing to run offscreen is a different product choice that needs an explicit clock independent of frame delivery. Verify shortcut, checkbox and native close paths. No hidden time should turn into a jump on resume under the recommended policy.

### 6 · Medium · The operator can lose the timing estimate

**Confirmed.** With the overlay measured, reload only the Controls renderer. It waited for a measurement while the overlay still displayed 00:19 and 232 WPM at 49 px. Restoring the font to 48 px brought the estimate back. Fresh launches varied between [waiting](default.png) and showing the estimate. The exact startup event order remains unconfirmed.

Controls clears local geometry on document or mode change. The main service keeps geometry keyed to the document, revision and mode, but bootstrap omits it and the subsequent Controls event carries dimensions alone. See `src/main/pacing.ts:12–29`, `src/main/ipc.ts:84–95,282–287`, `src/main/windows.ts:357–359` and `src/renderer/src/controls/Controls.tsx:77–86,109–111`.

**Change and acceptance.** Provide current, matching geometry on bootstrap and include its identity on updates. Ignore stale measurements. Reload either window, switch files and modes rapidly, and confirm the correct estimate appears without nudging a setting.

### 7 · Medium · Countdown, elapsed time and end state disagree

**Confirmed.** Full view displayed a countdown. With the same three-second countdown enabled, banner mode was already moving within the first second and had no countdown. Restart returned to 0% while the chronometer still showed 00:02. Pressing Play at 100% left the app paused at 100% by the next observation.

The full and banner views have separate loops. Elapsed time resets on document identity, while Restart only resets the controller’s playback fields. See `src/renderer/src/overlay/Overlay.tsx:136–164,322–383,505–533` and `src/main/application/controller.ts:19–48`.

**Change and acceptance.** Share start, countdown, pause, resume, completion and restart rules across views. Keep horizontal and vertical geometry separate. Count elapsed reading time from motion, reset on Restart and show Replay at the end. Test pause during countdown, restart on the same file and switching views during playback.

### 8 · Medium · Moving the eye-line can leave the opening words dimmed

**Confirmed.** At 85% eye-line with focus enabled, the first word began at y=244 while the clear band spanned approximately y=488–532. [The opening line is dark and the band cuts across later text](focus.png). Text padding is fixed at 40 and 60 viewport percent. The mask uses the chosen line and a font-relative unit on a separate element. See `src/renderer/src/overlay/overlay.css:110–121,167–174` and `Overlay.tsx:385–390,433–439`.

**Change and acceptance.** Derive leading space, trailing space and mask height from the chosen eye-line and measured text line height. Verify the first and last line are readable at 5%, 40% and 95%, with small and large type and both mirror axes.

## Architecture assessment

**Keep these boundaries.** The [current dependency chart](../../architecture.mmd) follows the code. The main process owns the workspace, document identity and file access. Controls receives playlist metadata. The overlay receives a narrower projection. The active body travels separately and the sender tracks its revision. The controller rejects progress from old sessions, revisions or seeks. Keep animation in the overlay and send small progress messages. See `src/main/windows.ts:154–160,335–359`, `src/main/platform/ipc-policy.ts:9–42`, `src/main/platform/overlay-projection.ts:3–34` and `src/main/application/controller.ts:64–92`.

**Keep the import and recovery path.** The importer bounds source reads and concurrency. The supervisor waits for worker exit before releasing capacity. The workspace forks before committing a playlist change, while metadata and legacy drafts have separate responsibilities. See `src/main/documents/import-service.ts:35–80`, `src/main/parser/supervisor.ts:36–55,79–85`, `src/main/application/app-store.ts:317–331` and `src/main/persistence/repositories.ts:34–99`. The reported failures do not justify a new framework, database or parser rewrite.

**Concentrate changes at three boundaries.**

1. Route native and on-screen commands through the same controller and pacing rules. Keep key registration and failure reporting in the main process. Do not grant file or settings privileges to the overlay.
2. Give both rendering modes one playback clock and one definition of text travel. Keep transforms local. Use measured travel for time remaining and cue landing. Preserve the current progress message checks.
3. Separate storage notifications from document publication. `AppStore.persistNow` calls listeners before `transact` adopts its candidate. The listener in `src/main/index.ts:148–155` also broadcasts the current snapshot and active document. IPC then publishes again after success in `src/main/ipc.ts:150–166,486–493`. Publish storage status independently and the adopted workspace once. Keep revision-based body deduplication.

**Risks inferred from source, without a reproduced user failure**

- **Cue landing.** `src/shared/cues.ts:28–39` divides stripped character position by text length. Controls and hotkeys seek to that fraction of pixel travel. Markdown headings, wrapping and uneven line lengths can displace the named cue. Confirm with an actual cue-marked production script at two widths. No such script was available in the tracked Markdown or text corpus. Measure cue positions against rendered content before changing the format.
- **Mixed revisions.** Controls and overlay match the body to metadata by ID alone in `Controls.tsx:137–140` and `Overlay.tsx:204–209`. Separate events could briefly pair old content and new metadata during same-file reload. Record both revisions during a slow reload to confirm. Require both fields to match and retain the last complete pair until its successor arrives.
- **Storage traffic.** Accepted progress calls `patchState`, which schedules a save with a one-second timer. That timer does not restart with each update. The subscription above can publish workspace state during steady playback. See `src/main/application/app-store.ts:44,196–202,275–303`. Measure actual writes and renderer events over a long read before altering durability. No write-rate or performance regression is claimed.

## Suggested delivery sequence

| Order | Scope | Evidence needed to accept |
| --- | --- | --- |
| 1 | Window placement, clicker ownership, mirror order and speed commands | Native clicks and keys, visible text anchors and the two target-speed sequences |
| 2 | Visibility, countdown, restart, timing bootstrap and eye-line | Same real caption file in both modes, renderer reload and resize, no stale estimates or skipped words |
| 3 | Run view and compact navigation | Compare all three window sizes with the current captures. Operate Open, Play, Pause, speed, cues and recovery by keyboard. Test a long document and an unavailable file. |
| 4 | Target desktop qualification | Check actual compositor stacking, monitor removal, beam splitter, clicker and a focused presentation. Re-run packaged tests and the release gate before shipping. |

The first change can preserve state schema v2, current file formats and existing scripts. If adding bootstrap fields, update the shared types, preload and both consumers together. Keep old profile imports readable and continue to restart paused and unarmed. Treat persisted panel preferences as optional UI state.

## Verification and limits

- **Baseline confirmed.** A clean `git archive` of `14a5349682313683c2fe5a9f7a493e9edcdc3fb5` used the checkout’s installed dependencies, Node 24.19.0, the public DOCX, PDF, legacy profile and the previous packaged overlay recovery corpus. `npm run check` exited 0. Typechecking passed, 31 files and 116 tests passed, zero failed, and the build succeeded. The audit changes only documentation and captures. No runtime or test delta is claimed.
- **Inputs.** The original NASA SRT mtime was 2026-09-04 22:12:34 CDT. Its SHA-256 matches [the source record](../../../test/fixtures/public/nasa-atom-alaska.provenance.json). The public DOCX and PDF were dated 2026-09-04 21:43:05 CDT and the recovery corpus manifest 2026-10-28 23:23:42 CDT. The [observations](observations.txt) include the gate output and measurements from the unmodified build.
- **Runtime.** Ran the built app in Electron under a 1600×1000 Xvfb display with fresh configuration directories. Playwright inspected the two actual renderers and exercised controls and their existing preload APIs. Native X11 events tested keyboard and pointer routing. The checkbox probe used a click followed by reading settled main-process state because immediate checkbox verification raced the asynchronous update. The layout studies used a separate session after the baseline observations.
- **Limits.** No full packaged release qualification, physical display, compositor, beam splitter, external deck, installation or uninstall was tested. KOS project `proj_teleprompt` lists compositor behavior and clean installation as open questions `qst_28d63e358f5c` and `qst_a376a5d56ddd`. The historical audit in `clm_1c6ab9391136` was not counted as current defects. The read-only scope follows `README.md:1–7` and `docs/ARCHITECTURE.md:3–16`.
