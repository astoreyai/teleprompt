import { app, dialog, ipcMain, screen, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { basename } from 'node:path'
import type { DocumentContent, DocumentId } from '../shared/contracts.js'
import type { OverlayGeometry, PreferencePatch, RendererRole } from '../shared/ipc.js'
import { DEFAULT_HOTKEYS, type Bounds, type HotkeyCommand } from '../shared/types.js'
import type { AppStore } from './application/app-store.js'
import type { AppController } from './application/controller.js'
import { exportablePreferences, sanitizePreferencePatch } from './application/preferences.js'
import type { DocumentImportService } from './documents/import-service.js'
import { saveTextAtomically } from './files/atomic-write.js'
import { supportedExtensions } from './files/file-policy.js'
import { readBoundedRegularFile } from './files/safe-reader.js'
import { validateBindings, type HotkeyManager } from './hotkeys.js'
import type { PacingService } from './pacing.js'
import { presentationCapability } from './presentation.js'
import { authorizeIpc, IPC_POLICY, type IpcChannel } from './platform/ipc-policy.js'
import { projectOverlaySnapshot } from './platform/overlay-projection.js'
import {
  applyOverlayEffects,
  arrangeWindows,
  broadcastActiveDocument,
  broadcastSnapshot,
  clampToDisplay,
  focusControls,
  getRendererRole,
  getRendererUrl,
  getWindows,
  recreateOverlay,
  isOverlayOpaque,
  sendOverlayGeometry,
  sendProgress,
  sendControlsEvent,
  setOverlayVisible,
} from './windows.js'

export type IpcDependencies = {
  ready: Promise<void>
  store: AppStore
  controller: AppController
  importer: DocumentImportService
  hotkeys: HotkeyManager
  pacing: PacingService
}

const registeredChannels = new Set<IpcChannel>()
let closingPhase: 'open' | 'draining' = 'open'
let importGeneration = 0
const inFlight = new Set<Promise<unknown>>()

export function setIpcClosing(phase: 'open' | 'draining'): void {
  if (phase === 'draining' && closingPhase === 'open') importGeneration += 1
  closingPhase = phase
  sendControlsEvent('app:closing', phase !== 'open')
}

export function cancelIpcImports(dependencies: IpcDependencies): void {
  importGeneration += 1
  dependencies.importer.cancelPending()
}

export async function drainIpcCommands(): Promise<void> {
  while (inFlight.size) await Promise.allSettled([...inFlight])
}

function assertMutationOpen(): void {
  if (closingPhase !== 'open') throw new Error('Teleprompt is closing; this operation was cancelled')
}

export function registerIpc(dependencies: IpcDependencies): void {
  if (registeredChannels.size > 0) throw new Error('IPC is already registered')
  let gesture: {
    win: BrowserWindow
    screenX: number
    screenY: number
    start: Bounds
    current: Bounds
    edge?: ResizeEdge
  } | null = null

  secureHandle('app:bootstrap', dependencies, (event) => {
    const snapshot = dependencies.store.getSnapshot()
    const activeDocument = activeContent(dependencies.store)
    if (getRendererRole(event.sender) === 'overlay') {
      return {
        snapshot: projectOverlaySnapshot(snapshot),
        activeDocument,
        hasStartupIssues: dependencies.store.getIssues().length > 0,
      }
    }
    return { snapshot, activeDocument, geometry: dependencies.pacing.getGeometry(), storageStatus: dependencies.store.getStorageStatus(), startupIssues: dependencies.store.getIssues(), overlayOpaque: isOverlayOpaque(), unresolvedDocuments: dependencies.store.getUnresolvedDocuments() }
  })

  secureHandle('documents:open', dependencies, async () => {
    const generation = importGeneration
    const result = await dialog.showOpenDialog({
      title: 'Open script files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Scripts and documents', extensions: supportedExtensions() },
        { name: 'All files', extensions: ['*'] },
      ],
    })
    if (result.canceled) return { loaded: [], errors: [] }
    assertMutationOpen()
    if (generation !== importGeneration) throw new Error('Document import was cancelled')
    const loaded = []
    const errors: Array<{ name: string; error: string }> = []
    for (const path of result.filePaths) {
      if (closingPhase !== 'open' || generation !== importGeneration) break
      try {
        const imported = await dependencies.importer.loadPath(path)
        assertMutationOpen()
        if (generation !== importGeneration) throw new Error('Document import was cancelled')
        loaded.push(await dependencies.store.addImportedDocument(imported, loaded.length === 0))
      } catch (error) {
        errors.push({ name: basename(path), error: formatError(error) })
        if (closingPhase !== 'open' || generation !== importGeneration) break
      }
    }
    if (loaded.length > 0) publish(dependencies, true)
    return { loaded, errors }
  })

  secureHandle('documents:openRecent', dependencies, async (_event, raw) => {
    const path = requirePath(raw)
    if (!dependencies.store.getSnapshot().recentFiles.includes(path)) {
      return { ok: false, error: 'recent file grant is no longer valid' }
    }
    return importOne(dependencies, path)
  })

  secureHandle('documents:openDropped', dependencies, async (_event, raw) => {
    return importOne(dependencies, requirePath(raw))
  })

  secureHandle('documents:select', dependencies, (_event, raw) => {
    const id = requireId(raw)
    const ok = dependencies.controller.selectDocument(id)
    if (ok) {
      dependencies.pacing.applyTarget()
      publish(dependencies, true)
    }
    return { ok }
  })

  secureHandle('documents:remove', dependencies, async (_event, raw) => {
    const request = requireRecord(raw)
    const result = await dependencies.store.removeDocument(
      requireId(request.id),
    )
    if (result.ok) publish(dependencies, true)
    return result
  })

  secureHandle('documents:reload', dependencies, async (_event, raw) => {
    const request = requireRecord(raw)
    const result = await dependencies.store.reloadDocument(
      requireId(request.id),
      dependencies.importer,
    )
    if (result.ok) publish(dependencies, true)
    return result
  })

  secureHandle('playback:toggle', dependencies, () => {
    const hidden = !dependencies.store.getSnapshot().overlayVisible
    const result = dependencies.controller.togglePlayback()
    if (result.ok && hidden) setOverlayVisible(true)
    broadcastSnapshot(dependencies.store.getSnapshot())
    return result
  })

  secureHandle('playback:restart', dependencies, () => {
    dependencies.controller.restart()
    broadcastSnapshot(dependencies.store.getSnapshot())
  })

  secureHandle('playback:seek', dependencies, (_event, raw) => {
    dependencies.controller.seek(requireNumber(raw, 0, 1))
    broadcastSnapshot(dependencies.store.getSnapshot())
  })

  secureHandle('playback:checkpoint', dependencies, (_event, raw) => {
    const request = requireRecord(raw)
    const result = dependencies.controller.checkpoint({
      documentId: requireId(request.documentId),
      revision: requireInteger(request.revision, 0, Number.MAX_SAFE_INTEGER),
      sessionId: requireString(request.sessionId, 'sessionId', 128),
      seekGeneration: requireInteger(request.seekGeneration, 0, Number.MAX_SAFE_INTEGER),
      position: requireNumber(request.position, 0, 1),
      terminal: request.terminal === true,
    })
    if (result.ok) {
      const position = dependencies.store.getSnapshot().scrollPosition
      sendProgress(position)
      if (request.terminal || position >= 1) broadcastSnapshot(dependencies.store.getSnapshot())
    }
    return result
  })

  secureHandle('preferences:update', dependencies, (_event, raw) => {
    return applyPreferences(dependencies, sanitizePreferencePatch(raw))
  })

  secureHandle('preferences:reset', dependencies, () => {
    const snapshot = dependencies.store.resetPreferences()
    dependencies.hotkeys.register()
    recreateOverlay()
    broadcastSnapshot(snapshot)
    return snapshot
  })

  secureHandle('preferences:clearRecent', dependencies, () => {
    const snapshot = dependencies.store.patchState({ recentFiles: [] })
    broadcastSnapshot(snapshot)
    return snapshot
  })

  secureHandle('preferences:export', dependencies, async () => {
    const result = await dialog.showSaveDialog({
      title: 'Export Teleprompt preferences',
      defaultPath: 'teleprompt-preferences.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    assertMutationOpen()
    if (result.canceled || !result.filePath) return { ok: false, error: 'cancelled' }
    try {
      const saved = await saveTextAtomically({
        targetPath: result.filePath,
        content: `${JSON.stringify(exportablePreferences(dependencies.store.getSnapshot()), null, 2)}\n`,
      })
      return saved.ok
        ? { ok: true, path: result.filePath }
        : { ok: false, error: 'error' in saved ? saved.error : saved.reason }
    } catch (error) {
      return { ok: false, error: formatError(error) }
    }
  })

  secureHandle('preferences:import', dependencies, async () => {
    const result = await dialog.showOpenDialog({
      title: 'Import Teleprompt preferences',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    assertMutationOpen()
    if (result.canceled || !result.filePaths[0]) return { ok: false, error: 'cancelled' }
    try {
      const file = await readBoundedRegularFile(result.filePaths[0], 1024 * 1024)
      assertMutationOpen()
      const raw = JSON.parse(file.bytes.toString('utf8')) as unknown
      const record = requireRecord(raw)
      if (record.version !== 1) return { ok: false, error: 'unsupported preference version' }
      const patch = sanitizePreferencePatch(record.preferences)
      const bindings = sanitizeHotkeys(record.hotkeyBindings)
      if (record.hotkeyBindings !== undefined && !bindings) throw new Error('Invalid hotkey bindings')
      applyPreferences(dependencies, patch)
      if (bindings) dependencies.hotkeys.rebind(bindings)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: formatError(error) }
    }
  })

  secureHandle('preferences:about', dependencies, () => ({
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    storePath: dependencies.store.getStorePath(),
  }))

  secureHandle('windows:arrange', dependencies, () => {
    arrangeWindows()
    broadcastSnapshot(dependencies.store.getSnapshot())
  })

  secureHandle('overlay:setVisible', dependencies, (_event, raw) => {
    const visible = requireBoolean(raw)
    dependencies.controller.setOverlayVisible(visible)
    setOverlayVisible(visible)
    broadcastSnapshot(dependencies.store.getSnapshot())
  })

  secureHandle('overlay:recreate', dependencies, () => {
    // A new renderer starts paused, like crash recovery.
    dependencies.controller.pause()
    recreateOverlay()
    broadcastSnapshot(dependencies.store.getSnapshot())
  })

  secureHandle('overlay:reportGeometry', dependencies, (_event, raw) => {
    const geometry = requireGeometry(raw)
    const changed = dependencies.pacing.setGeometry(geometry)
    const current = dependencies.pacing.getGeometry()
    if (current) sendOverlayGeometry(current)
    if (changed) broadcastSnapshot(dependencies.store.getSnapshot())
  })

  function startGesture(raw: unknown, edge?: ResizeEdge) {
    const [screenX, screenY] = requirePoint(raw)
    const win = getWindows().overlay
    if (!win || win.isDestroyed()) return
    const bounds = win.getBounds()
    const saved = dependencies.store.getSnapshot().overlayBounds
    // X11 can round each edge outward by a logical pixel. Keep the requested
    // rectangle across gestures unless the window manager actually changed it.
    const start = clampToDisplay({
      x: Math.abs(saved.x - bounds.x) <= 1 ? saved.x : bounds.x,
      y: Math.abs(saved.y - bounds.y) <= 1 ? saved.y : bounds.y,
      width: Math.abs(saved.width - bounds.width) <= 2 ? saved.width : bounds.width,
      height: Math.abs(saved.height - bounds.height) <= 2 ? saved.height : bounds.height,
    }, 'overlay')
    gesture = { win, screenX, screenY, start, current: start, edge }
  }

  function updateGesture(raw: unknown, resizing: boolean) {
    if (!gesture || !!gesture.edge !== resizing) return
    const { win, start, edge } = gesture
    if (win !== getWindows().overlay || win.isDestroyed()) return
    const [screenX, screenY] = requirePoint(raw)
    const dx = Math.round(screenX - gesture.screenX)
    const dy = Math.round(screenY - gesture.screenY)
    if (!edge) {
      // setPosition re-reads rounded bounds on every move, accumulating pixels.
      gesture.current = { ...start, x: start.x + dx, y: start.y + dy }
    } else {
      const work = screen.getDisplayMatching(start).workArea
      const right = start.x + start.width
      const bottom = start.y + start.height
      const minW = Math.min(200, work.width)
      const minH = Math.min(80, work.height)
      const x = edge.includes('w') ? Math.max(work.x, Math.min(start.x + dx, right - minW)) : start.x
      const y = edge.includes('n') ? Math.max(work.y, Math.min(start.y + dy, bottom - minH)) : start.y
      const endX = edge.includes('e') ? Math.min(work.x + work.width, Math.max(right + dx, x + minW)) : right
      const endY = edge.includes('s') ? Math.min(work.y + work.height, Math.max(bottom + dy, y + minH)) : bottom
      gesture.current = { x, y, width: endX - x, height: endY - y }
    }
    win.setBounds(gesture.current)
  }

  function finishGesture(resizing: boolean) {
    if (!gesture || !!gesture.edge !== resizing) return
    const { win, current, start } = gesture
    gesture = null
    if (current === start || win !== getWindows().overlay || win.isDestroyed()) return
    // Allow crossing monitors during a drag. Keep the handles reachable on release.
    const bounds = clampToDisplay(current, 'overlay')
    win.setBounds(bounds)
    // Electron's moved/resized completion events are unavailable on Linux.
    dependencies.store.patchState({ overlayBounds: bounds })
  }

  secureHandle('overlay:dragStart', dependencies, (_event, raw) => startGesture(raw))
  secureHandle('overlay:dragUpdate', dependencies, (_event, raw) => updateGesture(raw, false))
  secureHandle('overlay:dragEnd', dependencies, () => finishGesture(false))
  secureHandle('overlay:resizeStart', dependencies, (_event, raw) =>
    startGesture(raw, requireResizeEdge(requireRecord(raw).edge)))
  secureHandle('overlay:resizeUpdate', dependencies, (_event, raw) => updateGesture(raw, true))
  secureHandle('overlay:resizeEnd', dependencies, () => finishGesture(true))

  secureHandle('controls:focus', dependencies, () => focusControls())

  // Deferred so the reply is sent before the quit starts draining IPC.
  secureHandle('app:quit', dependencies, () => { setImmediate(() => app.quit()) })

  secureHandle('clicker:setArmed', dependencies, (_event, raw) => {
    return dependencies.hotkeys.setClickerArmed(requireBoolean(raw))
  })

  secureHandle('presentation:setArmed', dependencies, (_event, raw) => {
    const enabled = requireBoolean(raw)
    const capability = presentationCapability()
    dependencies.store.patchState({ drivePresentation: enabled && capability.ok })
    broadcastSnapshot(dependencies.store.getSnapshot())
  })

  secureHandle('presentation:status', dependencies, () => presentationCapability())

  secureHandle('hotkeys:update', dependencies, (_event, raw) => {
    const bindings = sanitizeHotkeys(raw)
    if (!bindings) throw new Error('invalid hotkey bindings')
    dependencies.hotkeys.rebind(bindings)
  })

  secureHandle('hotkeys:status', dependencies, () => dependencies.hotkeys.getStatus())

  secureHandle('platform:info', dependencies, () => ({
    platform: process.platform,
    displayServer:
      process.platform === 'linux' ? (process.env.XDG_SESSION_TYPE ?? 'unknown') : process.platform,
    contentProtectionSupported: process.platform !== 'linux',
  }))
}

export function unregisterIpc(): void {
  for (const channel of registeredChannels) ipcMain.removeHandler(channel)
  registeredChannels.clear()
}

export async function loadPathOnStartup(
  dependencies: IpcDependencies,
  path: string,
): Promise<boolean> {
  const generation = importGeneration
  try {
    const imported = await dependencies.importer.loadPath(path)
    assertMutationOpen()
    if (generation !== importGeneration) return false
    await dependencies.store.addImportedDocument(imported, true)
    publish(dependencies, true)
    return true
  } catch (error) {
    console.error('[startup-load]', basename(path), formatError(error))
    return false
  }
}

function secureHandle(
  channel: IpcChannel,
  dependencies: IpcDependencies,
  handler: (event: IpcMainInvokeEvent, raw?: unknown) => unknown,
): void {
  ipcMain.handle(channel, async (event, raw) => {
    const senderFrame = event.senderFrame
    if (!senderFrame) throw new Error('unauthorized IPC request')
    const role = getRendererRole(event.sender)
    const expectedUrl = role ? getRendererUrl(role) : null
    const allowed = authorizeIpc(channel, {
      role,
      frameUrl: senderFrame.url,
      expectedUrl,
      isMainFrame: senderFrame === senderFrame.top,
    })
    if (!allowed) throw new Error('unauthorized IPC request')
    if (closingPhase !== 'open') {
      if (channel !== 'app:bootstrap') throw new Error('Teleprompt is closing; this operation was cancelled')
    }
    const task = Promise.resolve().then(async () => {
      await dependencies.ready
      if (closingPhase !== 'open' && channel !== 'app:bootstrap') {
        throw new Error('Teleprompt is closing; this operation was cancelled')
      }
      return handler(event, raw)
    })
    inFlight.add(task)
    try {
      return await task
    } finally {
      inFlight.delete(task)
    }
  })
  registeredChannels.add(channel)
}

async function importOne(dependencies: IpcDependencies, path: string) {
  const generation = importGeneration
  try {
    const imported = await dependencies.importer.loadPath(path)
    assertMutationOpen()
    if (generation !== importGeneration) throw new Error('Document import was cancelled')
    const document = await dependencies.store.addImportedDocument(imported, true)
    publish(dependencies, true)
    return { ok: true, document } as const
  } catch (error) {
    return { ok: false, error: formatError(error) } as const
  }
}

function applyPreferences(dependencies: IpcDependencies, patch: PreferencePatch): ReturnType<AppStore['getSnapshot']> {
  const before = dependencies.store.getSnapshot()
  if (patch.scrollSpeed !== undefined && !patch.targetMode) {
    const { scrollSpeed, ...remaining } = patch
    if (Object.keys(remaining).length) dependencies.store.patchState(remaining)
    dependencies.controller.setManualSpeed(scrollSpeed)
  } else {
    dependencies.store.patchState(patch)
    dependencies.pacing.applyTarget()
  }
  if (patch.aboveFullscreen !== undefined && patch.aboveFullscreen !== before.aboveFullscreen) {
    recreateOverlay()
  }
  applyOverlayEffects()
  const snapshot = dependencies.store.getSnapshot()
  broadcastSnapshot(snapshot)
  return snapshot
}

function publish(dependencies: IpcDependencies, includeDocument: boolean): void {
  applyOverlayEffects()
  broadcastSnapshot(dependencies.store.getSnapshot())
  if (includeDocument) broadcastActiveDocument(activeContent(dependencies.store))
  sendControlsEvent('storage:issues', dependencies.store.getIssues())
  sendControlsEvent('storage:status', dependencies.store.getStorageStatus())
  sendControlsEvent('recovery:changed', dependencies.store.getUnresolvedDocuments())
}

function activeContent(store: AppStore): DocumentContent | null {
  const document = store.getActiveDocument()
  return document
    ? { id: document.id, revision: document.revision, content: document.content }
    : null
}

function requireRecord(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid request')
  return raw as Record<string, unknown>
}

function requireId(raw: unknown): DocumentId {
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).id : raw
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/.test(value)) {
    throw new Error('invalid document id')
  }
  return value
}

function requirePath(raw: unknown): string {
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).path : raw
  return requireString(value, 'path', 4096)
}

function requireString(raw: unknown, label: string, maxLength: number): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > maxLength) {
    throw new Error(`invalid ${label}`)
  }
  return raw
}

function requireNumber(raw: unknown, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new Error('invalid number')
  return Math.max(min, Math.min(max, raw))
}

function requireInteger(raw: unknown, min: number, max: number): number {
  return Math.floor(requireNumber(raw, min, max))
}

function requireBoolean(raw: unknown): boolean {
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).enabled : raw
  if (typeof value !== 'boolean') throw new Error('invalid boolean')
  return value
}

function requireGeometry(raw: unknown): OverlayGeometry {
  const request = requireRecord(raw)
  return {
    documentId: requireId(request.documentId),
    revision: requireInteger(request.revision, 0, Number.MAX_SAFE_INTEGER),
    bannerMode: requireBoolean(request.bannerMode),
    cuePositions: Array.isArray(request.cuePositions)
      ? request.cuePositions.slice(0, 1000).map(value => requireNumber(value, 0, 1))
      : [],
    textH: requireInteger(request.textH, 0, 100_000_000),
    viewportH: requireInteger(request.viewportH, 0, 100_000),
  }
}

function requirePoint(raw: unknown): [number, number] {
  const request = requireRecord(raw)
  return [
    requireNumber(request.screenX, -1_000_000, 1_000_000),
    requireNumber(request.screenY, -1_000_000, 1_000_000),
  ]
}

type ResizeEdge = 'se' | 'sw' | 'ne' | 'nw' | 'n' | 's' | 'e' | 'w'
function requireResizeEdge(raw: unknown): ResizeEdge {
  if (raw === 'se' || raw === 'sw' || raw === 'ne' || raw === 'nw' || raw === 'n' || raw === 's' || raw === 'e' || raw === 'w') {
    return raw
  }
  throw new Error('invalid resize edge')
}

function sanitizeHotkeys(raw: unknown): Record<HotkeyCommand, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const result = { ...DEFAULT_HOTKEYS }
  for (const command of Object.keys(DEFAULT_HOTKEYS) as HotkeyCommand[]) {
    const accelerator = record[command]
    if (typeof accelerator !== 'string' || accelerator.length < 1 || accelerator.length > 79) {
      return null
    }
    result[command] = accelerator
  }
  validateBindings(result)
  return result
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
