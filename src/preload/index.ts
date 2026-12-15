import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import type { AppSnapshot, DocumentContent, DocumentFormat, DocumentId, OverlaySnapshot } from '../shared/contracts.js'
import type { ControlsApi, ControlsBootstrapPayload, OverlayGeometry, OverlayApi, OverlayBootstrapPayload, PreferencePatch } from '../shared/ipc.js'
import type { HotkeyCommand } from '../shared/types.js'

const surface = process.argv
  .find((argument) => argument.startsWith('--teleprompt-surface='))
  ?.split('=')[1]

const on = <T>(channel: string, callback: (payload: T) => void): (() => void) => {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.off(channel, listener)
}

let largestSinceRelease = 0
let releaseTimer: ReturnType<typeof setTimeout> | null = null
const trackDocumentMemory = (document: DocumentContent | null): void => {
  if (releaseTimer) clearTimeout(releaseTimer)
  releaseTimer = null
  const length = document?.content.length ?? 0
  largestSinceRelease = Math.max(largestSinceRelease, length)
  // A large-to-small transition discards substantial Blink layout state.
  // Wait for the new view to settle, and cancel if more content arrives.
  if (largestSinceRelease >= 500_000 && length <= largestSinceRelease / 4) {
    releaseTimer = setTimeout(() => {
      releaseTimer = null
      webFrame.clearCache()
      largestSinceRelease = length
      // The overlay can still hold the previous layout after the first purge.
      // Give deferred frame disposal one more pass, cancelled on the next file.
      if (surface === 'overlay') {
        releaseTimer = setTimeout(() => {
          releaseTimer = null
          webFrame.clearCache()
        }, 2000)
      }
    }, 250)
  }
}

const bootstrap = async <T extends ControlsBootstrapPayload | OverlayBootstrapPayload>(): Promise<T> => {
  const payload: T = await ipcRenderer.invoke('app:bootstrap')
  trackDocumentMemory(payload.activeDocument)
  return payload
}

const onActiveDocument = (callback: (document: DocumentContent | null) => void): (() => void) => {
  const unsubscribe = on<DocumentContent | null>('document:changed', (document) => {
    callback(document)
    trackDocumentMemory(document)
  })
  return () => {
    if (releaseTimer) clearTimeout(releaseTimer)
    unsubscribe()
  }
}

if (surface === 'controls') {
  const api: ControlsApi = {
    onStorageStatus: callback => on('storage:status', callback),
    onStorageIssues: (callback) => on<string[]>('storage:issues', callback),
    onClosingChanged: (callback) => on<boolean>('app:closing', callback),
    onUnresolvedDocuments: (callback) => on('recovery:changed', callback),
    bootstrap: () => bootstrap<ControlsBootstrapPayload>(),
    openFiles: () => ipcRenderer.invoke('documents:open'),
    openRecent: (path) => ipcRenderer.invoke('documents:openRecent', { path }),
    openDroppedFile: (file) => {
      const path = webUtils.getPathForFile(file)
      if (!path) return Promise.resolve({ ok: false, error: 'dropped file has no local path' })
      return ipcRenderer.invoke('documents:openDropped', { path })
    },
    selectDocument: (id) => ipcRenderer.invoke('documents:select', { id }),
    removeDocument: (id) =>
      ipcRenderer.invoke('documents:remove', { id }),
    reloadDocument: (id) =>
      ipcRenderer.invoke('documents:reload', { id }),
    togglePlayback: () => ipcRenderer.invoke('playback:toggle'),
    restartPlayback: () => ipcRenderer.invoke('playback:restart'),
    seek: (position) => ipcRenderer.invoke('playback:seek', position),
    updatePreferences: (patch: PreferencePatch) => ipcRenderer.invoke('preferences:update', patch),
    setOverlayVisible: (visible) => ipcRenderer.invoke('overlay:setVisible', visible),
    recreateOverlay: () => ipcRenderer.invoke('overlay:recreate'),
    onOverlayOpaque: (callback) => on<boolean>('overlay:opaque', callback),
    quit: () => ipcRenderer.invoke('app:quit'),
    arrangeWindows: () => ipcRenderer.invoke('windows:arrange'),
    onHotkeyStatus: callback => on<{ failed: string[] }>('hotkeys:statusChanged', callback),
    setClickerArmed: (enabled) => ipcRenderer.invoke('clicker:setArmed', enabled),
    setPresentationArmed: (enabled) =>
      ipcRenderer.invoke('presentation:setArmed', enabled),
    updateHotkeys: (bindings: Record<HotkeyCommand, string>) =>
      ipcRenderer.invoke('hotkeys:update', bindings),
    getHotkeyStatus: () => ipcRenderer.invoke('hotkeys:status'),
    getPlatformInfo: () => ipcRenderer.invoke('platform:info'),
    getPresentationStatus: () => ipcRenderer.invoke('presentation:status'),
    resetPreferences: () => ipcRenderer.invoke('preferences:reset'),
    clearRecentFiles: () => ipcRenderer.invoke('preferences:clearRecent'),
    exportPreferences: () => ipcRenderer.invoke('preferences:export'),
    importPreferences: () => ipcRenderer.invoke('preferences:import'),
    getAbout: () => ipcRenderer.invoke('preferences:about'),
    onSnapshot: (callback) => on<AppSnapshot>('snapshot:changed', callback),
    onActiveDocument,
    onProgress: (callback) => on<number>('playback:progress', callback),
    onOverlayGeometry: (callback) =>
      on<OverlayGeometry>('overlay:geometry', callback),
  }
  contextBridge.exposeInMainWorld('controlsApi', api)
} else if (surface === 'overlay') {
  const api: OverlayApi = {
    bootstrap: () => bootstrap<OverlayBootstrapPayload>(),
    togglePlayback: () => ipcRenderer.invoke('playback:toggle'),
    focusControls: () => ipcRenderer.invoke('controls:focus'),
    checkpoint: (input) => ipcRenderer.invoke('playback:checkpoint', input),
    reportGeometry: (geometry) => ipcRenderer.invoke('overlay:reportGeometry', geometry),
    dragStart: (screenX, screenY) =>
      ipcRenderer.invoke('overlay:dragStart', { screenX, screenY }),
    dragUpdate: (screenX, screenY) =>
      ipcRenderer.invoke('overlay:dragUpdate', { screenX, screenY }),
    dragEnd: () => ipcRenderer.invoke('overlay:dragEnd'),
    resizeStart: (screenX, screenY, edge) =>
      ipcRenderer.invoke('overlay:resizeStart', { screenX, screenY, edge }),
    resizeUpdate: (screenX, screenY) =>
      ipcRenderer.invoke('overlay:resizeUpdate', { screenX, screenY }),
    resizeEnd: () => ipcRenderer.invoke('overlay:resizeEnd'),
    onSnapshot: (callback) => on<OverlaySnapshot>('snapshot:changed', callback),
    onActiveDocument,
  }
  contextBridge.exposeInMainWorld('overlayApi', api)
} else {
  throw new Error('unknown Teleprompt preload surface')
}

export type { ControlsApi, OverlayApi, DocumentContent, DocumentFormat, DocumentId }
