import { randomUUID } from 'node:crypto'
import type { AppSnapshot, DocumentId, DocumentRecord } from '../../shared/contracts.js'

export type ControllerStateStore = {
  getSnapshot(): AppSnapshot
  getActiveDocument(): DocumentRecord | null
  patchState(
    patch: Partial<Omit<AppSnapshot, 'schemaVersion' | 'documents' | 'activeDocumentId'>>,
  ): AppSnapshot
  selectDocument(id: DocumentId): boolean
}

export class AppController {
  constructor(
    private readonly store: ControllerStateStore,
    private readonly createSessionId: () => string = randomUUID,
  ) {}

  play(): { ok: true; sessionId: string } | { ok: false; reason: 'no-document' } {
    if (!this.store.getActiveDocument()) return { ok: false, reason: 'no-document' }
    const sessionId = this.createSessionId()
    const replay = this.store.getSnapshot().scrollPosition >= 1
    this.store.patchState({
      playing: true,
      overlayVisible: true,
      ...(replay ? { scrollPosition: 0 } : {}),
      playbackSessionId: sessionId,
      seekGeneration: 0,
    })
    return { ok: true, sessionId }
  }

  setOverlayVisible(visible: boolean): AppSnapshot {
    return this.store.patchState({
      overlayVisible: visible,
      ...(!visible && { playing: false, playbackSessionId: null }),
    })
  }

  setManualSpeed(speed: number): AppSnapshot {
    return this.store.patchState({
      scrollSpeed: Math.max(1, Math.min(2000, speed)),
      targetMode: null, targetDurationSec: null, targetWpm: null,
    })
  }

  pause(): AppSnapshot {
    return this.store.patchState({ playing: false, playbackSessionId: null })
  }

  togglePlayback(): { ok: true; sessionId?: string } | { ok: false; reason: 'no-document' } {
    if (this.store.getSnapshot().playing) {
      this.pause()
      return { ok: true }
    }
    return this.play()
  }

  restart(): AppSnapshot {
    return this.store.patchState({
      playing: false,
      playbackSessionId: null,
      scrollPosition: 0,
    })
  }

  seek(position: number): AppSnapshot {
    const next = Number.isFinite(position) ? Math.max(0, Math.min(1, position)) : 0
    return this.store.patchState({
      scrollPosition: next,
      seekGeneration: this.store.getSnapshot().seekGeneration + 1,
      ...(next >= 1 ? { playing: false, playbackSessionId: null } : {}),
    })
  }

  selectDocument(id: DocumentId): boolean {
    this.pause()
    return this.store.selectDocument(id)
  }

  checkpoint(input: {
    documentId: DocumentId
    revision: number
    sessionId: string
    seekGeneration: number
    position: number
    terminal: boolean
  }): { ok: true } | { ok: false; reason: 'stale' | 'invalid' } {
    if (!Number.isFinite(input.position)) return { ok: false, reason: 'invalid' }
    const snapshot = this.store.getSnapshot()
    const active = this.store.getActiveDocument()
    if (
      !snapshot.playing ||
      !active ||
      active.id !== input.documentId ||
      active.revision !== input.revision ||
      snapshot.playbackSessionId !== input.sessionId ||
      snapshot.seekGeneration !== input.seekGeneration
    ) {
      return { ok: false, reason: 'stale' }
    }
    const position = Math.max(0, Math.min(1, input.position))
    this.store.patchState({
      scrollPosition: position,
      ...(input.terminal || position >= 1
        ? { playing: false, playbackSessionId: null }
        : {}),
    })
    return { ok: true }
  }
}
