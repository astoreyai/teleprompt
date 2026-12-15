# Changelog

## Unreleased

- Detect an overlay window created without an alpha channel (no compositor running at that moment), report it in Controls with a retry, and recreate the overlay the next time it is shown.
- Apply overlay opacity in the renderer. Electron's window opacity does nothing on Linux, so the slider had no effect. The floor is now 20%, and a fainter saved value resets to the default with a notice.
- Bundle OpenDyslexic Bold (SIL OFL 1.1) so that font choice works without a system install.
- Quit when Controls is closed while the overlay is hidden, instead of leaving a process with no window.
- Add a Quit button to the Controls header and a Ctrl+Q shortcut in the Controls window.
- Remove the stock Electron menu from packaged builds.
- Controls: name the two transparency sliders, show manual speed in WPM, remove the duplicate overlay toggle from the pacing column, label the preview as source text when the overlay renders Markdown, and raise the smallest labels to 12px.
- Test transparency in the packaged suite with a synthetic compositor selection.

## 1.1.1 — 2026-10-28

- Apply imported preference changes to playback pacing and overlay window construction immediately.
- Return the final calculated playback state from preference updates and surface capability-status errors.
- Update Electron, DOMPurify, Vite, Vitest, and vulnerable transitive dependencies.
- Exercise native preference import with genuine application state and isolate native test portals from the desktop session.
- Correct the read-only release checklist and document current qualification and limitations.

## 1.1.0 — 2026-09-05

- Read and play local files with a bounded operator preview and the existing playback, appearance, cue, shortcut, and presentation settings.
- Remove document editing, source saving, voice recognition, and their IPC APIs. Deny microphone permissions; preserve old recovery drafts for reading.
- Load the selected file first, restore remaining files in the background, and show the actual last-successful metadata timestamp.
- Avoid resending an unchanged script body when settings save; track successful delivery by document ID and revision for each window, resetting after reload or recovery.
- Prevent concurrent directory replacement from redirecting Linux crash cleanup.
- Wait for actual parser exit before releasing import capacity; escalate stuck workers to SIGKILL, sample parser RSS against 512 MiB, and enforce PDF output limits page by page.
- Add genuine public document, native process, and captured application-state qualification. Record the matched five-minute memory comparison and remaining limits in the dated release audit.

## 1.0.3 — 2026-09-04

- Refuse symlink directory roots during startup crash-artifact cleanup, preventing the reproduced deletion of unrelated JSON files.
- Replace fabricated diagnostic inputs with a captured public GitHub log line and actual filesystem checks; record fixture provenance.
- Enforce real-input qualification before local test, watch, and coverage commands.
- Add real-report cleanup and installed-startup regression coverage. The reviewed subset expands from 80 to 89 tests; eight legacy suites still require real-input qualification.

## 1.0.2 — 2026-09-04

- Release unused renderer resources after large-to-small document transitions, including restored documents, while preserving native Undo/Redo.
- Exercise native clipboard paste in isolated stress runs; report proportional and private memory across descendants launched by all process threads.
- Record application archive hashes with stress measurements and fail persisted reports when memory sampling fails.
- Install the native clipboard dependency in CI and use the isolated packaged-test runner. Full qualification still requires real-input conversion of nine legacy suites and a publishable document corpus.

## 1.0.1 — 2026-09-04

- Preserve pending editor text during native and renderer-initiated close, keep storage failures visible, and retain recoverable draft references.
- Bound renderer recovery across window replacements and reject delayed playback checkpoints after a seek.
- Repair PDF importing inside Electron's utility process; tighten archive validation and import admission.
- Refresh vulnerable dependencies and preserve sandboxing in the AppImage launcher.
- Add real-input packaged and measured stress checks. Full release qualification remains blocked on legacy test conversion and device/corpus coverage.

Notable user-visible and architectural changes are recorded here. Teleprompt follows semantic versioning from the 1.0 release onward.

## 1.0.0 — 2026-07-19

Teleprompt 1.0 is a reliability rebase of the original Linux desktop application. It is a Linux x64 release; Windows and macOS are not qualified targets.

### Added

- Durable private recovery drafts for every acknowledged unsaved edit.
- Stable document IDs, optimistic revisions, and serialized document mutations.
- Bounded multi-format imports through a killable Electron utility process.
- Atomic lossless-source saves, external-edit conflict detection, and Save a copy.
- Strict state schemas with backup recovery, invalid-state quarantine, and legacy migration.
- Role-specific controls and overlay APIs with exact IPC sender authorization.
- Bounded renderer recreation, startup issue reporting, local redacted diagnostics, and crash-artifact retention.
- Responsive, keyboard-accessible controls with explicit loading, recovery, conflict, platform, voice, and hotkey states.
- Unit and coverage gates, fused-binary Playwright recovery tests, repeated soak tests, artifact verification, checksums, and Linux CI.

### Fixed

- Stopped the `clean-exit` to `launch-failed` renderer reload loop observed in historical crash logs.
- Prevented extracted PDF, DOCX, ODT, RTF, HTML, SRT, and VTT text from overwriting the original structured source.
- Prevented delayed editor writes from landing on a different playlist item.
- Prevented rejected oversized edits from replacing the last valid draft.
- Made metadata persistence recover after a transient write failure instead of poisoning all later saves.
- Removed high-frequency full-workspace broadcasts during scrolling.
- Recovered from a corrupt primary state file when a valid backup exists.
- Contained parser, presentation-driver, and renderer failures at their owning process boundaries.

### Security and privacy

- Enabled renderer sandboxing, context isolation, navigation denial, a restrictive content security policy, a private production protocol, and hardened Electron fuses.
- Minimized overlay data and authority; it cannot access files, settings, recent paths, hotkey configuration, or microphone consent.
- Added regular-file-only, symlink-refusing, bounded reads and archive expansion safeguards.
- Made voice pacing explicitly consented, visible, revocable, and off after restart.
- Kept Crashpad local-only and bounded while scrubbing secret-like environment values before startup.

### Known constraints

- Release artifacts are unsigned and there is no automatic update channel.
- Linux cannot exclude the overlay from screen capture through Electron.
- Presentation driving is X11-only and requires `xdotool`; Wayland window and global-hotkey behavior varies by compositor.
- Voice recognition availability and service privacy depend on Chromium and the host platform.
- Image-only PDFs are rejected, and transformed document imports preserve text rather than source layout.

See [the architectural review](docs/ARCHITECTURE_REVIEW.md) for evidence, severity, remediation, and residual risk details.
