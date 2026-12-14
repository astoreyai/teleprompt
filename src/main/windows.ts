import { app, BrowserWindow, dialog, screen, type WebContents } from 'electron'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AppSnapshot, DocumentContent } from '../shared/contracts.js'
import type { OverlayGeometry, RendererRole } from '../shared/ipc.js'
import type { Bounds } from '../shared/types.js'
import { RendererRecoveryPolicy, type RendererExitReason } from './lifecycle/recovery-policy.js'
import { logCrash } from './log.js'
import { projectOverlaySnapshot } from './platform/overlay-projection.js'
import { x11WindowHasAlpha } from './platform/window-alpha.js'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const PRELOAD = join(__dirname, '../preload/index.js')
function rendererDevUrl(): string | undefined {
  return app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
}

export type Windows = { overlay?: BrowserWindow; controls?: BrowserWindow }

type WindowRuntime = {
  getSnapshot(): AppSnapshot
  updateBounds(key: 'overlayBounds' | 'controlsBounds', bounds: Bounds): void
  onRendererGone(role: RendererRole, reason: string): void
  onControlsClose(win: BrowserWindow): void
  onOverlayVisibilityChanged(visible: boolean): void
  isQuitting(): boolean
  canCloseControls(): boolean
}

let runtime: WindowRuntime | null = null
const windows: Windows = {}
const recoveryDisposers = new WeakMap<BrowserWindow, () => void>()
const recreatingWindows = new WeakSet<BrowserWindow>()
const renderProcessGoneWindows = new WeakSet<BrowserWindow>()
const readyWindows = new WeakSet<BrowserWindow>()
const deliveredDocuments = new WeakMap<BrowserWindow, { id: string; revision: number } | null>()
// The role survives BrowserWindow replacement, so crashes cannot reset their own budget.
const recovery = {
  controls: { policy: new RendererRecoveryPolicy(), timer: null as ReturnType<typeof setTimeout> | null, stopped: false },
  overlay: { policy: new RendererRecoveryPolicy(), timer: null as ReturnType<typeof setTimeout> | null, stopped: false },
}

export function stopWindowRecovery(): void {
  for (const state of Object.values(recovery)) {
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
  }
}


export function configureWindowRuntime(next: WindowRuntime): void {
  runtime = next
}

function getRuntime(): WindowRuntime {
  if (!runtime) throw new Error('window runtime has not been configured')
  return runtime
}

export function getWindows(): Windows {
  return windows
}

// True only when the overlay window is known to have no alpha channel.
let overlayOpaque = false

export function isOverlayOpaque(): boolean {
  return overlayOpaque
}

async function checkOverlayAlpha(win: BrowserWindow): Promise<void> {
  const alpha = await x11WindowHasAlpha(win.getNativeWindowHandle())
  if (win.isDestroyed() || windows.overlay !== win) return
  // A desktop with no compositor rebuilds the overlay at every show; record only the change.
  if (alpha === false && !overlayOpaque) logCrash('overlay window has no alpha channel; no compositor was running when it was created')
  overlayOpaque = alpha === false
  sendControlsEvent('overlay:opaque', overlayOpaque)
}

export function getRendererRole(contents: WebContents): RendererRole | null {
  if (windows.controls?.webContents.id === contents.id) return 'controls'
  if (windows.overlay?.webContents.id === contents.id) return 'overlay'
  return null
}

export function getRendererUrl(role: RendererRole): string | null {
  const developmentUrl = rendererDevUrl()
  return developmentUrl
    ? new URL(`${role}.html`, ensureTrailingSlash(developmentUrl)).toString()
    : `teleprompt://app/${role}.html`
}

export function createOverlay(): BrowserWindow {
  const existing = windows.overlay
  if (existing && !existing.isDestroyed()) return existing
  const snapshot = getRuntime().getSnapshot()
  const bounds = clampToDisplay(snapshot.overlayBounds, 'overlay')
  const opts: Electron.BrowserWindowConstructorOptions = {
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    // The native frameless resize border intercepts pointer presses before the web handles.
    resizable: false,
    hasShadow: false,
    focusable: !snapshot.clickThrough,
    show: snapshot.overlayVisible,
    webPreferences: secureWebPreferences('overlay'),
  }
  if (process.platform === 'linux' && snapshot.aboveFullscreen) opts.type = 'notification'

  const win = new BrowserWindow(opts)
  // The initial native frame can round up at fractional scale. Use the same
  // logical rectangle as subsequent moves and resizes from the first frame.
  win.setBounds(bounds)
  windows.overlay = win
  win.setAlwaysOnTop(true, 'screen-saver', 1)
  win.setVisibleOnAllWorkspaces(true)
  hardenWebContents(win)
  recoveryDisposers.set(win, attachCrashRecovery(win, 'overlay'))
  win.on('moved', () => persistBounds('overlayBounds', win))
  win.on('resized', () => persistBounds('overlayBounds', win))
  win.on('closed', () => {
    recoveryDisposers.get(win)?.()
    recoveryDisposers.delete(win)
    if (windows.overlay === win) windows.overlay = undefined
    stopCursorPoll()
    stopTopReassertPoll()
    if (!getRuntime().isQuitting() && !recreatingWindows.has(win)) {
      getRuntime().onOverlayVisibilityChanged(false)
    }
  })
  void loadRouteWithRetry(win, 'overlay')
  void checkOverlayAlpha(win)
  applyOverlayEffects()
  return win
}

export function createControls(): BrowserWindow {
  const existing = windows.controls
  if (existing && !existing.isDestroyed()) return existing
  const snapshot = getRuntime().getSnapshot()
  const win = new BrowserWindow({
    ...clampToDisplay(snapshot.controlsBounds, 'controls'),
    title: 'Teleprompt — Controls',
    minWidth: 560,
    minHeight: 360,
    webPreferences: secureWebPreferences('controls'),
  })
  windows.controls = win
  hardenWebContents(win)
  recoveryDisposers.set(win, attachCrashRecovery(win, 'controls'))
  win.on('moved', () => persistBounds('controlsBounds', win))
  win.on('resized', () => persistBounds('controlsBounds', win))
  win.webContents.on('will-prevent-unload', (event) => {
    if (getRuntime().canCloseControls()) event.preventDefault()
    else getRuntime().onControlsClose(win)
  })
  win.on('close', (event) => {
    if (!getRuntime().canCloseControls()) {
      event.preventDefault()
      getRuntime().onControlsClose(win)
    }
  })
  win.on('closed', () => {
    recoveryDisposers.get(win)?.()
    recoveryDisposers.delete(win)
    if (windows.controls === win) windows.controls = undefined
  })
  void loadRouteWithRetry(win, 'controls')
  return win
}

function secureWebPreferences(role: RendererRole): Electron.WebPreferences {
  return {
    preload: PRELOAD,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: role === 'controls',
    additionalArguments: [`--teleprompt-surface=${role}`],
  }
}

function hardenWebContents(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())
}

function attachCrashRecovery(win: BrowserWindow, role: RendererRole): () => void {
  const state = recovery[role]
  let pendingUnresponsive = false
  const cancelTimer = () => {
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
    pendingUnresponsive = false
  }
  const recover = (reason: RendererExitReason) => {
    if (state.stopped || state.timer || win.isDestroyed() || windows[role] !== win) return
    const decision = state.policy.decide({ reason, now: Date.now(), appQuitting: getRuntime().isQuitting() })
    if (decision.action === 'none') return
    if (decision.action === 'give-up') {
      state.stopped = true
      logCrash(`renderer recovery budget exhausted[${role}]`)
      // Async native UI keeps IPC and the other surface alive while recovery is stopped.
      void dialog.showMessageBox({
        type: 'error',
        title: 'Teleprompt renderer failed',
        message: `The ${role} window repeatedly failed and automatic recovery has stopped.`,
        detail: 'Recovery drafts are preserved. Retry starts a new recovery budget.',
        buttons: ['Keep stopped', 'Retry'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }).then(({ response }) => {
        if (response !== 1 || getRuntime().isQuitting() || windows[role] !== win) return
        state.policy.reset()
        state.stopped = false
        role === 'overlay' ? recreateOverlay() : recreateControls()
      }).catch((error) => logCrash(`recovery dialog failed[${role}]: ${formatError(error)}`))
      return
    }
    state.timer = setTimeout(() => {
      state.timer = null
      if (getRuntime().isQuitting() || win.isDestroyed() || windows[role] !== win) return
      if (decision.action === 'recreate') role === 'overlay' ? recreateOverlay() : recreateControls()
      else void loadRouteWithRetry(win, role)
    }, decision.delayMs)
  }
  const onGone = (_event: Electron.Event, details: Electron.RenderProcessGoneDetails) => {
    readyWindows.delete(win)
    deliveredDocuments.delete(win)
    renderProcessGoneWindows.add(win)
    cancelTimer()
    logCrash(`render-process-gone[${role}] reason=${details.reason} exitCode=${details.exitCode}`)
    getRuntime().onRendererGone(role, details.reason)
    recover(details.reason)
  }
  const onUnresponsive = () => {
    if (state.timer || state.stopped || getRuntime().isQuitting()) return
    logCrash(`unresponsive[${role}]`)
    getRuntime().onRendererGone(role, 'unresponsive')
    pendingUnresponsive = true
    state.timer = setTimeout(() => {
      state.timer = null
      pendingUnresponsive = false
      readyWindows.delete(win)
      deliveredDocuments.delete(win)
      recover('unresponsive')
    }, 5_000)
  }
  const onResponsive = () => {
    logCrash(`responsive[${role}]`)
    if (pendingUnresponsive) cancelTimer()
  }
  const onStartedLoading = () => {
    readyWindows.delete(win)
    deliveredDocuments.delete(win)
  }
  const onLoaded = () => {
    if (win.isDestroyed() || windows[role] !== win) return
    renderProcessGoneWindows.delete(win)
    readyWindows.add(win)
    // The alpha check can finish before Controls is ready to receive its result.
    if (role === 'controls') sendControlsEvent('overlay:opaque', overlayOpaque)
  }
  const onLoadFailure = (
    _event: Electron.Event, code: number, description: string, url: string, isMainFrame: boolean,
  ) => {
    if (isMainFrame && code !== -3) logCrash(`did-fail-load[${role}] ${code} ${description} ${url}`)
  }
  win.webContents.on('render-process-gone', onGone)
  win.webContents.on('unresponsive', onUnresponsive)
  win.webContents.on('responsive', onResponsive)
  win.webContents.on('did-start-loading', onStartedLoading)
  win.webContents.on('did-finish-load', onLoaded)
  win.webContents.on('did-fail-load', onLoadFailure)
  return () => {
    cancelTimer()
    readyWindows.delete(win)
    deliveredDocuments.delete(win)
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.off('render-process-gone', onGone)
      win.webContents.off('unresponsive', onUnresponsive)
      win.webContents.off('responsive', onResponsive)
      win.webContents.off('did-start-loading', onStartedLoading)
      win.webContents.off('did-finish-load', onLoaded)
      win.webContents.off('did-fail-load', onLoadFailure)
    }
  }
}

async function loadRoute(win: BrowserWindow, role: RendererRole): Promise<void> {
  if (rendererDevUrl()) {
    await win.loadURL(getRendererUrl(role)!)
    if (role === 'controls' && process.env.OPEN_DEVTOOLS === '1') {
      win.webContents.openDevTools({ mode: 'detach' })
    }
  } else {
    await win.loadURL(`teleprompt://app/${role}.html`)
  }
}

async function loadRouteWithRetry(win: BrowserWindow, role: RendererRole): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await loadRoute(win, role)
      return
    } catch (error) {
      logCrash(`renderer load failed[${role}] attempt=${attempt}: ${formatError(error)}`)
      if (
        getRuntime().isQuitting() ||
        win.isDestroyed() ||
        windows[role] !== win ||
        renderProcessGoneWindows.has(win)
      ) return
      if (attempt < 3) await wait(250 * 2 ** (attempt - 1))
    }
  }
  if (!getRuntime().isQuitting() && !win.isDestroyed() && windows[role] === win) {
    void dialog.showMessageBox({
      type: 'error', title: 'Teleprompt window failed to load',
      message: `The ${role} surface could not be loaded after three attempts. Restart Teleprompt; recovery drafts are preserved.`,
    }).catch((error) => logCrash(`load failure dialog: ${formatError(error)}`))
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, milliseconds))
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith('/') ? value : `${value}/`
}

function persistBounds(key: 'overlayBounds' | 'controlsBounds', win: BrowserWindow): void {
  if (!win.isDestroyed()) getRuntime().updateBounds(key, win.getBounds())
}

export function clampToDisplay(bounds: Bounds, role: RendererRole): Bounds {
  const display = screen.getDisplayMatching(bounds)
  const work = display.workArea
  const minWidth = role === 'controls' ? Math.min(560, work.width) : Math.min(200, work.width)
  const minHeight = role === 'controls' ? Math.min(360, work.height) : Math.min(80, work.height)
  const width = Math.max(minWidth, Math.min(bounds.width, work.width))
  const height = Math.max(minHeight, Math.min(bounds.height, work.height))
  return {
    x: Math.max(work.x, Math.min(bounds.x, work.x + work.width - width)),
    y: Math.max(work.y, Math.min(bounds.y, work.y + work.height - height)),
    width,
    height,
  }
}

export function broadcastSnapshot(snapshot: AppSnapshot): void {
  sendToWindow(windows.controls, 'snapshot:changed', snapshot)
  sendToWindow(windows.overlay, 'snapshot:changed', projectOverlaySnapshot(snapshot))
}

export function broadcastActiveDocument(document: DocumentContent | null): void {
  for (const win of [windows.overlay, windows.controls]) {
    if (!win) continue
    const previous = deliveredDocuments.get(win)
    if (previous !== undefined && (document === null
      ? previous === null
      : previous?.id === document.id && previous.revision === document.revision)) continue
    if (sendToWindow(win, 'document:changed', document)) {
      deliveredDocuments.set(win, document ? { id: document.id, revision: document.revision } : null)
    }
  }
}

export function sendProgress(position: number): void {
  sendToWindow(windows.controls, 'playback:progress', position)
}

export function sendOverlayGeometry(geometry: OverlayGeometry): void {
  sendToWindow(windows.controls, 'overlay:geometry', geometry)
}

export function sendControlsEvent(
  channel: 'hotkeys:statusChanged' | 'app:closing' | 'storage:issues' | 'storage:status' | 'recovery:changed' | 'overlay:opaque',
  payload: unknown,
): void {
  sendToWindow(windows.controls, channel, payload)
}

function sendToWindow(win: BrowserWindow | undefined, channel: string, payload: unknown): boolean {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed() ||
      renderProcessGoneWindows.has(win) || !readyWindows.has(win)) return false
  try {
    win.webContents.send(channel, payload)
    return true
  } catch (error) {
    // A renderer can exit between the readiness check and native send.
    logCrash(`renderer send failed[${channel}]: ${formatError(error)}`)
    return false
  }
}

export function recreateOverlay(): BrowserWindow {
  destroyForRecreation('overlay')
  stopCursorPoll()
  stopTopReassertPoll()
  return createOverlay()
}

export function recreateControls(): BrowserWindow {
  destroyForRecreation('controls')
  return createControls()
}

function destroyForRecreation(role: RendererRole): void {
  const existing = windows[role]
  if (!existing || existing.isDestroyed()) return
  recoveryDisposers.get(existing)?.()
  recoveryDisposers.delete(existing)
  recreatingWindows.add(existing)
  existing.destroy()
  windows[role] = undefined
}

export function focusControls(): void {
  const win = createControls()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// Preserve the default reading width to avoid excessive reflow on long scripts.
// Stack the windows if needed. On small screens keep transport clear for Show and play.
export function arrangeWindows(): void {
  const { workArea: work } = screen.getDisplayMatching(getRuntime().getSnapshot().controlsBounds)
  const gap = 12
  const readerWidth = Math.min(900, work.width - 4 * gap)
  const sideBySide = work.width >= 840 + readerWidth + 3 * gap
  const stacked = !sideBySide && work.height >= 900
  const width = Math.min(1100, work.width - (sideBySide ? readerWidth + 3 * gap : 2 * gap))
  const height = Math.min(760, stacked ? Math.floor(work.height * 0.6) : work.height - 4 * gap)
  const controls = clampToDisplay({ x: work.x + gap, y: work.y + 3 * gap, width, height }, 'controls')
  const overlay = clampToDisplay({
    x: sideBySide ? controls.x + width + gap : controls.x + Math.round((width - readerWidth) / 2),
    y: stacked ? controls.y + height + gap : sideBySide ? controls.y : controls.y + 70,
    width: readerWidth,
    height: Math.min(600, stacked ? work.height - height - 5 * gap : sideBySide ? height : height - 170),
  }, 'overlay')
  const runtime = getRuntime()
  runtime.updateBounds('controlsBounds', controls)
  runtime.updateBounds('overlayBounds', overlay)
  windows.controls?.setBounds(controls)
  windows.overlay?.setBounds(overlay)
  if (!sideBySide && !stacked) {
    runtime.onOverlayVisibilityChanged(false)
    windows.overlay?.hide()
  }
}

export function setOverlayVisible(visible: boolean): void {
  // An opaque window can only gain transparency by being created again.
  // Recreating a window that is already showing would only reload it.
  if (visible) (overlayOpaque && !windows.overlay?.isVisible() ? recreateOverlay() : createOverlay()).show()
  else windows.overlay?.hide()
}

export function applyOverlayEffects(): void {
  const win = windows.overlay
  if (!win || win.isDestroyed()) {
    stopCursorPoll()
    stopTopReassertPoll()
    return
  }
  const snapshot = getRuntime().getSnapshot()
  win.setContentProtection(snapshot.hideFromCapture)
  if (snapshot.overlayVisible) win.show()
  else win.hide()
  if (snapshot.clickThrough) {
    win.setIgnoreMouseEvents(true, { forward: true })
    startCursorPoll()
  } else {
    stopCursorPoll()
    win.setIgnoreMouseEvents(false)
  }
  if (snapshot.aboveFullscreen) startTopReassertPoll()
  else stopTopReassertPoll()
}

const DRAG_STRIP_HEIGHT = 28
const CURSOR_POLL_MS = 50
const TOP_REASSERT_MS = 500
let cursorPollTimer: ReturnType<typeof setInterval> | null = null
let topReassertTimer: ReturnType<typeof setInterval> | null = null

function startCursorPoll(): void {
  if (cursorPollTimer) return
  cursorPollTimer = setInterval(() => {
    const win = windows.overlay
    if (!win || win.isDestroyed() || !win.isVisible()) return
    const pos = screen.getCursorScreenPoint()
    const bounds = win.getBounds()
    const inDragZone =
      pos.x >= bounds.x &&
      pos.x <= bounds.x + bounds.width &&
      pos.y >= bounds.y &&
      pos.y <= bounds.y + DRAG_STRIP_HEIGHT
    win.setIgnoreMouseEvents(!inDragZone, { forward: true })
  }, CURSOR_POLL_MS)
  cursorPollTimer.unref?.()
}

export function stopCursorPoll(): void {
  if (cursorPollTimer) clearInterval(cursorPollTimer)
  cursorPollTimer = null
}

function startTopReassertPoll(): void {
  if (topReassertTimer) return
  topReassertTimer = setInterval(() => {
    const win = windows.overlay
    if (!win || win.isDestroyed() || !win.isVisible()) return
    try {
      win.setAlwaysOnTop(true, 'screen-saver', 1)
      win.moveTop()
    } catch (error) {
      logCrash(`always-on-top reassert failed: ${formatError(error)}`)
    }
  }, TOP_REASSERT_MS)
  topReassertTimer.unref?.()
}

export function stopTopReassertPoll(): void {
  if (topReassertTimer) clearInterval(topReassertTimer)
  topReassertTimer = null
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
