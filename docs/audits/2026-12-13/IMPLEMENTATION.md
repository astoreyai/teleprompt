# Teleprompt desktop · implementation and reassessment

13 December 2026 · Linux x64 · local changes on `14a5349682313683c2fe5a9f7a493e9edcdc3fb5` · [Baseline audit](README.md) · [Architecture](../../ARCHITECTURE.md)

All eight reported failures have code changes and regression coverage. Keep the two-window design, read-only documents and v2 metadata. Main owns commands, persistence and keyboard registration. The reader owns motion and text layout. A desktop release still needs physical display, clicker and installation checks.

## Operator workflow

[![Run view with the NASA Alaska captions in the packaged app](implemented/run.png)](implemented/run.png)

**Run** combines the playlist, script preview, timing, speed, visibility and transport. The preview displays up to 32,768 characters. Use **Reload source** after editing the file elsewhere. **Appearance** includes **Arrange windows** to recover from an awkward saved placement. **Shortcuts** holds clicker, presentation and keyboard setup. **Preferences** holds import, export and diagnostics. On narrow windows **Menu** opens navigation and the playlist. Escape closes it and returns keyboard focus.

[![Compact Run view at 560 by 360](implemented/compact.png)](implemented/compact.png)

[800×600](implemented/tablet.png) · [Compact menu](implemented/menu.png) · [Appearance](implemented/Appearance.png) · [Reader](implemented/reader.png) · [Vertical mirror](implemented/mirror.png) · [85% eye-line](implemented/eye.png)

These are captures of the running application with the original NASA SRT. They replace the layout studies for review. The separate Android port was outside this change. The desktop preview uses 20 px type in `src/renderer/src/controls/controls.css:800–809`. The compact navigation breakpoint is 820 px in that stylesheet and `Controls.tsx:21–26`.

## What changed and how it was checked

Source locations refer to this working tree. The test column points to `e2e/operator.spec.ts`. Supplementary measurements use the packaged Electron binary, Playwright and native X11 input in fresh Xvfb sessions.

| Original failure | Implemented behavior | Evidence |
| --- | --- | --- |
| 1. Overlay intercepted Play | Fresh profiles place windows side by side or stacked. When neither fits, the reader opens hidden with Show and play. Saved bounds remain in use. | `src/main/index.ts:116–119`, `windows.ts:410–436`. Test line 32 sends a native pointer click. Supplementary clicks reached Play and Pause at 560×360 and 1366×768. |
| 2. False clicker status | Reserved shortcuts are rejected before rebinding, including during import. Failure to acquire both Page keys releases the acquired key and reports the conflict. | `src/main/hotkeys.ts:26–34,82–115`, `ipc.ts:260–264,586–598`. Tests at 69 and 201 use real key events and a second application holding Page Up. |
| 3. Vertical mirroring reversed the script | The viewport mirrors independently of motion. The transport stays upright. | `src/renderer/src/overlay/Overlay.tsx:318–354`. Test at 105 and the 96-position measurement below. |
| 4. Speed up reduced speed or lost the change | Both keyboard and slider use 1–2,000 px/s. A manual adjustment clears duration and WPM targets. | `src/main/application/controller.ts:40–45`, `hotkeys.ts:125–128`, `ipc.ts:481–491`. Test at 69 starts above 400 px/s, increases speed and toggles the shadow. |
| 5. Hidden playback skipped text | Hide pauses and closes the session. Show alone stays paused. Play shows the reader and resumes from the last accepted checkpoint. | `controller.ts:19–38`, `src/main/index.ts:143–145`. Test at 32 and 2.3-second hidden intervals in both modes. |
| 6. Time disappeared after reload | Bootstrap and updates carry measured travel with the active ID, revision and mode. Controls filters unrelated measurements. | `src/main/pacing.ts:12–35`, `ipc.ts:83–94,289–295`, `Controls.tsx:171–178`. Test at 141 reloads Controls. Supplementary playback reloaded both windows. |
| 7. Countdown, elapsed time and completion disagreed | Both modes use one clock. Countdown precedes motion, Restart clears elapsed time and Replay starts at zero. | `src/renderer/src/overlay/use-playback.ts:5–97`, `controller.ts:19–31,58–74`. Test at 141 covers cancelling countdown and replay. Both modes also reached natural completion and replayed. |
| 8. Eye-line missed the readable text | Padding, focus mask and guide use the same line height and keep a full line visible near each edge. | `Overlay.tsx:253–274,347–365`. Test at 105 checks the opening and closing words at 5%, 40% and 95%. |

## Architecture reassessment

- **Document delivery.** Each window waits for matching IDs and revisions before showing a replacement body. The previous complete pair stays on screen while waiting. See `src/renderer/src/shared/use-document.ts:6–34` and the packaged selection and reload tests in `e2e/app.spec.ts:10,62`. This protects against the race inferred in the audit. The original race was never observed directly.
- **Cue landing.** Buttons and shortcuts use the first printable character after each marker, measured in rendered coordinates. Banner mode accounts for flattened whitespace. If Markdown removes an anchor, the character fraction remains a fallback. See `Overlay.tsx:173–201,221–245,275–294`, `src/main/hotkeys.ts:172–174` and `e2e/operator.spec.ts:169`. The test adds a labelled synthetic marker to the real repository README and checks two font sizes. A production cue-marked script was unavailable.
- **Storage.** A timed save emits storage status. A completed background restore also publishes the adopted workspace. See `src/main/application/app-store.ts:151` and `src/main/index.ts:152–160`. In an eight-second read, full snapshots went from 8 to 1 and body events from 1 to 0. Both runs delivered 32 progress events and 7 distinct save timestamps. These are callback counts. Different reader dimensions changed the travel distance, so no throughput gain is inferred.
- **Compatibility.** The main process, preload and both windows ship together. Rebuild them together to use the new geometry and window commands. Existing v2 metadata and legacy recovery inputs retain their format. Existing profiles with a reserved binding display a conflict until reassigned. No source files, installed application or live profile were migrated.

## Validation and corrections

[Recorded measurements and package hashes](implemented/verification.txt) · [Original fixtures, timestamps and baseline](observations.txt)

| Check | Baseline | Updated local build |
| --- | --- | --- |
| `npm run check` | 116 passed in 31 files | 116 passed in 31 files, typecheck and build succeeded |
| `npm run test:real` | Real fixtures also used in baseline check | 116 passed, same suite as above |
| Packaged tests | 22 passed | 28 passed in `npm run check:release`, including six new operator cases |
| `npm audit` | 1 critical, 2 high, 11 moderate | 11 moderate. `npm audit --omit=dev` reported zero |
| Three consecutive packaged passes | No earlier three-pass result used | 84 of 84 passed with retries disabled in 5.3 minutes |
| Repeated large-to-small selection, no retry | 6 of 6 passed | 20 of 20 passed on the final build with the original 512 MiB limit and 15-second deadline |

**Corrections during implementation.** The first redesign passed the single release check but failed the new-file memory case twice in 84 repeated tests. In a focused comparison the first redesign failed 3 of 6, while widening the reader alone still failed 1 of 6. Applying spacing before measuring the text passed 6 of 6 even at the narrow width. The final arrangement keeps the 900 px reader width when it fits, stacks the windows when needed and sets the text padding before layout. These measurements implicate repeated layout and heavy wrapping. They do not identify a particular browser allocation.

The first spacing revision used CSS line-height units. A seek changed computed padding from 13.2 to 21 px at 24 px type, and the mirror regression test failed. The final reader derives padding and line height from one pixel value. A separate geometry probe sampled the first, middle and last characters at 0%, 50% and 100% travel, for all four mirror combinations, full and banner modes, 24 and 72 px type, and 5%, 40% and 95% eye-lines in full mode. Across the 96 observations the maximum change after undoing the mirror transform was zero pixels. Maximum endpoint distance to the guide was 2.91 px. These are DOM range measurements in Chromium, with no physical optics involved.

**Additional checks.** A native import dialog rejected a synthetic test-only Page Down conflict in a snapshot of real preferences and preserved the prior bindings, target mode and overlay window. The three extracted packages each passed native Play and Pause clicks, switching to banner while running, and switching during countdown at 1024×768. Checksum verification, `npm run verify:artifact`, `chartcheck docs/architecture.mmd` and `git diff --check` passed. The artifact verifier checks layout and Electron fuse configuration. It cannot establish runtime ASAR integrity on Linux.

**Local packaging.** The dependency update uses DOMPurify 3.5.1, cross-spawn 7.1.2 and a tar 8.1.8 override scoped to app-builder-lib. A clean install verified the revised lockfile. The local checkout produced the final AppImage, Debian package and tar archive with `npm run package -- --publish never`. Local outputs under `release/` retain version 1.1.1. Identify this build by the hashes in `release/SHA256SUMS.txt` and keep it separate from published builds. The builder warned that desktopName is unset, so desktop grouping still needs a native check. The remaining moderate development advisories merit a separate tooling update. The automatic forced fix proposed downgrading electron-builder.

A longer run then reproduced a 700,559,360-byte private footprint after returning to a small script. The 250 ms cleanup inherited from `4aedd8a` did not consistently bring the total below the test ceiling. The reader now makes a second cache-release pass two seconds later unless the operator switches files again. See `src/preload/index.ts:16–51`. The exact Chromium retention mechanism remains unconfirmed. The test deadline and threshold are unchanged.

An earlier repetition ended with status 143 after 59 passes. The source of the termination is unknown. During a later failing run I moved an interim package before all tests had stopped, causing 14 additional launch errors. Both runs are excluded from acceptance. The final checks used an unchanged binary throughout. All 84 repeated tests passed without retries. Those initial checks used a local build.

## Installation check

The first Debian upgrade from 1.1.0 exposed group and world write permissions on packaged runtime files. The Linux build now sets directories and executables to 0755 and data to 0644. The artifact check rejected the original output and passed the replacement. The rebuilt Debian package contained no group or world writable entries. Reinstalling it preserved the executable and app.asar bytes. Package verification passed and all 28 end-to-end tests passed against the installed executable with retries disabled under Xvfb. The tests used isolated profiles.

The build still carries version 1.1.1. Use the final package hashes in the [verification record](implemented/verification.txt) to distinguish it from earlier builds.

## Remaining risks and priorities

1. **Large-file performance.** The five-minute packaged stress test passed 157 cycles. A cycle combined selection, periodic reload, mode and mirror changes, layout, playback and seeking. Median cycle time was 260 ms, the 95th percentile was 5.71 s and the maximum was 7.94 s against the 10 s test limit. Selection alone took 39 ms at the median and 587 ms at the 95th percentile. Sampled private memory peaked at 1.55 GiB across the app processes during this workload. The 512 MiB recovery threshold applies after leaving a large file. The workload included a 9,112,572-byte TypeScript source file, with other tests running concurrently. It preserved source hashes and restored the selected document, settings and paused state. See `e2e/stress.spec.ts:11–28,63–126`. Before changing rendering strategy, profile parsing, layout and painting separately with the longest actual presentation script. The aggregate peak cannot identify the slowest phase.
2. **Target desktop.** Confirm stacking, monitor removal, fullscreen behavior and shortcut routing with the intended compositor, optical rig, hardware clicker and focused presentation. Test installation, upgrade and removal on a clean system before publishing. The app ran on isolated X11 displays. KOS `proj_teleprompt` questions `qst_28d63e358f5c` and `qst_a376a5d56ddd` remain open.
3. **Usability.** The evidence confirms geometry, input handling and screen layout. It does not measure reading comfort. Validate the 20 px preview and default line spacing in a live rehearsal. The reader's line-height multiplier is 1.4 in `src/renderer/src/overlay/Overlay.tsx:253`.
