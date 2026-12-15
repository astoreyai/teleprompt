import type {
  AppSnapshot,
  DocumentContent,
  DocumentId,
  DocumentMeta,
  OverlaySnapshot,
} from './contracts.js'
import type { HotkeyCommand } from './types.js'

export type RendererRole = 'controls' | 'overlay'

export type PlatformInfo = {
  platform: NodeJS.Platform
  displayServer: string
  contentProtectionSupported: boolean
}

export type PresentationStatus = { ok: boolean; reason?: string }

export type AppAbout = {
  appVersion: string
  electronVersion: string
  nodeVersion: string
  storePath: string
}

export type ControlsBootstrapPayload = {
  snapshot: AppSnapshot
  activeDocument: DocumentContent | null
  storageStatus: { lastPersistedAt: number | null; restoring: boolean }
  geometry: OverlayGeometry | null
  startupIssues: string[]
  overlayOpaque: boolean
  unresolvedDocuments: Omit<DocumentMeta, 'saveMode'>[]
}

export type OverlayBootstrapPayload = {
  snapshot: OverlaySnapshot
  activeDocument: DocumentContent | null
  hasStartupIssues: boolean
}

export type PreferencePatch = Partial<
  Pick<
    AppSnapshot,
    | 'scrollSpeed'
    | 'opacity'
    | 'bgDim'
    | 'fontSize'
    | 'fontFamily'
    | 'fontColor'
    | 'textShadow'
    | 'mirrorH'
    | 'mirrorV'
    | 'eyeLinePosition'
    | 'showEyeLine'
    | 'focusMode'
    | 'clickThrough'
    | 'hideFromCapture'
    | 'markdown'
    | 'bannerMode'
    | 'bannerPosition'
    | 'clickerStep'
    | 'showChronometer'
    | 'countdownEnabled'
    | 'countdownSeconds'
    | 'showCueHud'
    | 'aboveFullscreen'
    | 'targetMode'
    | 'targetDurationSec'
    | 'targetWpm'
  >
>

export type ControlsApi = {
  onStorageStatus(callback: (status: { lastPersistedAt: number | null; restoring: boolean }) => void): () => void
  onStorageIssues(callback: (issues: string[]) => void): () => void
  onClosingChanged(callback: (closing: boolean) => void): () => void
  onUnresolvedDocuments(callback: (documents: Omit<DocumentMeta, 'saveMode'>[]) => void): () => void
  bootstrap(): Promise<ControlsBootstrapPayload>
  openFiles(): Promise<{ loaded: DocumentMeta[]; errors: Array<{ name: string; error: string }> }>
  openRecent(path: string): Promise<{ ok: true; document: DocumentMeta } | { ok: false; error: string }>
  openDroppedFile(file: File): Promise<{ ok: true; document: DocumentMeta } | { ok: false; error: string }>
  selectDocument(id: DocumentId): Promise<{ ok: boolean }>
  removeDocument(id: DocumentId): Promise<{ ok: true } | { ok: false; reason: 'not-found' | 'dirty' }>
  reloadDocument(id: DocumentId): Promise<{ ok: true } | { ok: false; reason: string }>
  togglePlayback(): Promise<{ ok: boolean; reason?: string }>
  restartPlayback(): Promise<void>
  seek(position: number): Promise<void>
  updatePreferences(patch: PreferencePatch): Promise<AppSnapshot>
  setOverlayVisible(visible: boolean): Promise<void>
  recreateOverlay(): Promise<void>
  onOverlayOpaque(callback: (opaque: boolean) => void): () => void
  quit(): Promise<void>
  arrangeWindows(): Promise<void>
  setClickerArmed(enabled: boolean): Promise<{ failed: string[] }>
  onHotkeyStatus(callback: (status: { failed: string[] }) => void): () => void
  setPresentationArmed(enabled: boolean): Promise<void>
  updateHotkeys(bindings: Record<HotkeyCommand, string>): Promise<void>
  getHotkeyStatus(): Promise<{ failed: string[] }>
  getPlatformInfo(): Promise<PlatformInfo>
  getPresentationStatus(): Promise<PresentationStatus>
  resetPreferences(): Promise<AppSnapshot>
  clearRecentFiles(): Promise<AppSnapshot>
  exportPreferences(): Promise<{ ok: boolean; path?: string; error?: string }>
  importPreferences(): Promise<{ ok: boolean; error?: string }>
  getAbout(): Promise<AppAbout>
  onSnapshot(callback: (snapshot: AppSnapshot) => void): () => void
  onActiveDocument(callback: (document: DocumentContent | null) => void): () => void
  onProgress(callback: (position: number) => void): () => void
  onOverlayGeometry(callback: (geometry: OverlayGeometry) => void): () => void
}

export type OverlayApi = {
  bootstrap(): Promise<OverlayBootstrapPayload>
  togglePlayback(): Promise<{ ok: boolean; reason?: string }>
  focusControls(): Promise<void>
  checkpoint(input: {
    documentId: DocumentId
    revision: number
    sessionId: string
    seekGeneration: number
    position: number
    terminal: boolean
  }): Promise<{ ok: boolean; reason?: string }>
  reportGeometry(geometry: OverlayGeometry): Promise<void>
  dragStart(screenX: number, screenY: number): Promise<void>
  dragUpdate(screenX: number, screenY: number): Promise<void>
  dragEnd(): Promise<void>
  resizeStart(screenX: number, screenY: number, edge: string): Promise<void>
  resizeUpdate(screenX: number, screenY: number): Promise<void>
  resizeEnd(): Promise<void>
  onSnapshot(callback: (snapshot: OverlaySnapshot) => void): () => void
  onActiveDocument(callback: (document: DocumentContent | null) => void): () => void
}


export type OverlayGeometry = {
  documentId: DocumentId
  revision: number
  bannerMode: boolean
  cuePositions: number[]
  textH: number
  viewportH: number
}
