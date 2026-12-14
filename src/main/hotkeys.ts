import { globalShortcut } from 'electron'
import type { PacingService } from './pacing.js'
import { MIN_OPACITY } from '../shared/contracts.js'
import { DEFAULT_HOTKEYS, type HotkeyCommand } from '../shared/types.js'
import type { AppStore } from './application/app-store.js'
import type { AppController } from './application/controller.js'
import { sendDeckKey } from './presentation.js'
import {
  applyOverlayEffects,
  broadcastActiveDocument,
  broadcastSnapshot,
  setOverlayVisible,
  sendControlsEvent,
} from './windows.js'

const CLICKER_BINDINGS = ['PageDown', 'PageUp'] as const

function canonical(key: string): string {
  return key.toLowerCase().split('+').map(part => part.trim()
    .replace(/^(commandorcontrol|cmdorctrl|control)$/, 'ctrl')
    .replace(/^option$/, 'alt')).sort().join('+')
}

const reserved = new Set([...CLICKER_BINDINGS.map(canonical),
  ...Array.from({ length: 9 }, (_, i) => canonical(`Ctrl+Alt+${i + 1}`))])

export function validateBindings(bindings: Record<HotkeyCommand, string>): void {
  const seen = new Set<string>()
  for (const key of Object.values(bindings)) {
    const normalized = canonical(key)
    if (reserved.has(normalized)) throw new Error(`${key} is reserved for the clicker or cue jumps.`)
    if (seen.has(normalized)) throw new Error(`${key} is already assigned.`)
    seen.add(normalized)
  }
}

export class HotkeyManager {
  private clickerActive = false
  private clickerFailures: string[] = []
  private readonly failedAccelerators = new Set<string>()

  constructor(
    private readonly store: AppStore,
    private readonly controller: AppController,
    private readonly pacing: PacingService,
  ) {}

  getStatus(): { failed: string[] } {
    return { failed: [...new Set([...this.failedAccelerators, ...this.clickerFailures])] }
  }

  register(): void {
    globalShortcut.unregisterAll()
    this.failedAccelerators.clear()
    this.clickerActive = false
    const bindings = { ...DEFAULT_HOTKEYS, ...this.store.getSnapshot().hotkeyBindings }
    for (const command of Object.keys(bindings) as HotkeyCommand[]) {
      const accelerator = bindings[command]
      // Old profiles can contain collisions. Keep their labels visible for repair.
      if (reserved.has(canonical(accelerator))) {
        this.failedAccelerators.add(accelerator)
        continue
      }
      if (accelerator) this.tryRegister(accelerator, () => this.handle(command))
    }
    for (let index = 1; index <= 9; index += 1) {
      this.tryRegister(`CommandOrControl+Alt+${index}`, () => this.jumpToCue(index - 1))
    }
    this.setClickerArmed(this.store.getSnapshot().clickerMode)
  }

  rebind(bindings: Record<HotkeyCommand, string>): void {
    this.store.patchState({ hotkeyBindings: { ...bindings } })
    this.register()
  }

  unregister(): void {
    globalShortcut.unregisterAll()
    this.failedAccelerators.clear()
    this.clickerActive = false
  }

  setClickerArmed(enabled: boolean): { failed: string[] } {
    this.clickerFailures = []
    if (enabled && !this.clickerActive) {
      const acquired: string[] = []
      for (const key of CLICKER_BINDINGS) {
        if (!this.tryRegister(key, () => this.stepScroll(key === 'PageDown' ? 1 : -1))) {
          this.clickerFailures.push(key)
          for (const registered of acquired) globalShortcut.unregister(registered)
          break
        }
        acquired.push(key)
      }
      this.clickerActive = acquired.length === CLICKER_BINDINGS.length
    } else if (!enabled && this.clickerActive) {
      for (const key of CLICKER_BINDINGS) globalShortcut.unregister(key)
      this.clickerActive = false
    }
    if (this.store.getSnapshot().clickerMode !== this.clickerActive) {
      this.store.patchState({ clickerMode: this.clickerActive })
    }
    const status = this.getStatus()
    sendControlsEvent('hotkeys:statusChanged', status)
    broadcastSnapshot(this.store.getSnapshot())
    return { failed: this.clickerFailures }
  }

  private tryRegister(accelerator: string, callback: () => void): boolean {
    try {
      if (globalShortcut.register(accelerator, callback)) return true
    } catch {
      // An invalid accelerator and a key held by another app both leave no binding.
    }
    if (!CLICKER_BINDINGS.some(key => key === accelerator)) this.failedAccelerators.add(accelerator)
    return false
  }

  private handle(command: HotkeyCommand): void {
    const snapshot = this.store.getSnapshot()
    switch (command) {
      case 'play-pause':
        if (this.controller.togglePlayback().ok && !snapshot.overlayVisible) setOverlayVisible(true)
        break
      case 'speed-up':
        this.controller.setManualSpeed(snapshot.scrollSpeed + 10)
        break
      case 'speed-down':
        this.controller.setManualSpeed(snapshot.scrollSpeed - 10)
        break
      case 'opacity-up':
        this.store.patchState({ opacity: Math.min(1, +(snapshot.opacity + 0.05).toFixed(2)) })
        break
      case 'opacity-down':
        this.store.patchState({ opacity: Math.max(MIN_OPACITY, +(snapshot.opacity - 0.05).toFixed(2)) })
        break
      case 'next-file':
      case 'prev-file': {
        if (snapshot.documents.length === 0) return
        const current = snapshot.documents.findIndex(
          (document) => document.id === snapshot.activeDocumentId,
        )
        const direction = command === 'next-file' ? 1 : -1
        const index =
          (Math.max(0, current) + direction + snapshot.documents.length) % snapshot.documents.length
        this.controller.selectDocument(snapshot.documents[index].id)
        break
      }
      case 'toggle-overlay': {
        const visible = !snapshot.overlayVisible
        this.controller.setOverlayVisible(visible)
        setOverlayVisible(visible)
        break
      }
      case 'toggle-click-through':
        this.store.patchState({ clickThrough: !snapshot.clickThrough })
        break
      case 'restart':
        this.controller.restart()
        break
    }
    this.publish(command === 'next-file' || command === 'prev-file')
  }

  private stepScroll(direction: 1 | -1): void {
    const snapshot = this.store.getSnapshot()
    this.controller.seek(snapshot.scrollPosition + direction * snapshot.clickerStep)
    if (snapshot.drivePresentation) void sendDeckKey(direction === 1 ? 'advance' : 'back')
    this.publish(false)
  }

  private jumpToCue(index: number): void {
    const position = this.pacing.getGeometry()?.cuePositions[index]
    if (position === undefined) return
    this.controller.seek(position)
    this.publish(false)
  }

  private publish(includeDocument: boolean): void {
    applyOverlayEffects()
    broadcastSnapshot(this.store.getSnapshot())
    if (includeDocument) {
      const document = this.store.getActiveDocument()
      broadcastActiveDocument(
        document ? { id: document.id, revision: document.revision, content: document.content } : null,
      )
    }
  }
}
