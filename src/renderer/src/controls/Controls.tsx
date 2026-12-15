import { useEffect, useMemo, useRef, useState } from 'react'
import { parseCues, stripCues } from '../../../shared/cues'
import { useDocumentPair } from '../shared/use-document'
import type { AppSnapshot, DocumentMeta } from '../../../shared/contracts'
import type { OverlayGeometry, PlatformInfo, PreferencePatch, PresentationStatus } from '../../../shared/ipc'
import { countWords } from '../../../shared/text'
import { Appearance } from './Appearance'
import { PacingPanel } from './PacingPanel'
import type { HotkeyCommand } from '../../../shared/types'
import { HotkeysPanel } from './HotkeysPanel'
import { SettingsPanel } from './SettingsPanel'
import { shouldRenderMarkdown } from '../shared/render-policy'
import { ConfirmDialog, Panel, Range, Toggle, type ConfirmRequest } from './ui'

const sections = ['Run', 'Appearance', 'Shortcuts', 'Preferences'] as const

export function Controls() {
  const { snapshot, documentContent, setSnapshot, setDocumentContent, onProgress } = useDocumentPair<AppSnapshot>()
  const [section, setSection] = useState<(typeof sections)[number]>('Run')
  const menu = useRef<HTMLDialogElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 820px)').matches)
  useEffect(() => {
    const query = matchMedia('(max-width: 820px)')
    const change = () => {
      menu.current?.close()
      setCompact(query.matches)
    }
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  useEffect(() => {
    const quitOnCtrlQ = (event: KeyboardEvent) => {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'q') void window.controlsApi.quit()
    }
    window.addEventListener('keydown', quitOnCtrlQ)
    return () => window.removeEventListener('keydown', quitOnCtrlQ)
  }, [])
  const [closing, setClosing] = useState(false)
  const [unresolvedDocuments, setUnresolvedDocuments] = useState<Array<Omit<DocumentMeta, 'saveMode'>>>([])
  const [startupIssues, setStartupIssues] = useState<string[]>([])
  const [storageStatus, setStorageStatus] = useState<{ lastPersistedAt: number | null; restoring: boolean }>({
    lastPersistedAt: null,
    restoring: false,
  })
  const [fatalError, setFatalError] = useState<string | null>(null)
  const [platform, setPlatform] = useState<PlatformInfo | null>(null)
  const [presentation, setPresentation] = useState<PresentationStatus | null>(null)
  const [failedHotkeys, setFailedHotkeys] = useState<string[]>([])
  const [measurement, setMeasurement] = useState<OverlayGeometry | null>(null)
  const [overlayOpaque, setOverlayOpaque] = useState(false)
  const [opaqueDismissed, setOpaqueDismissed] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const confirmationBusy = useRef(false)
  const confirmationRef = useRef<ConfirmRequest | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const derivedContent = useMemo(() => {
    const source = documentContent?.content ?? ''
    const visible = stripCues(source)
    return {
      visible,
      wordCount: countWords(visible),
      cues: parseCues(source),
    }
  }, [documentContent?.id, documentContent?.revision, documentContent?.content])

  const showToast = (message: string, timeoutMs = 5000) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = setTimeout(() => setToast(null), timeoutMs)
  }

  const perform = async (operation: () => Promise<unknown>): Promise<void> => {
    try {
      await operation()
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'The operation could not be completed')
    }
  }

  useEffect(() => {
    const unsubscribeClosing = window.controlsApi.onClosingChanged((value) => {
      setClosing(value)
      if (value) {
        confirmationRef.current?.resolve(false)
        setConfirmRequest(null)
      }
    })
    const unsubscribeUnresolved = window.controlsApi.onUnresolvedDocuments(setUnresolvedDocuments)
    const unsubscribeSnapshot = window.controlsApi.onSnapshot(setSnapshot)
    const unsubscribeDocument = window.controlsApi.onActiveDocument(setDocumentContent)
    const unsubscribeProgress = window.controlsApi.onProgress(onProgress)
    const unsubscribeHotkeys = window.controlsApi.onHotkeyStatus((status) => setFailedHotkeys(status.failed))
    const unsubscribeStorage = window.controlsApi.onStorageIssues(setStartupIssues)
    const unsubscribeStorageStatus = window.controlsApi.onStorageStatus(setStorageStatus)
    const unsubscribeGeometry = window.controlsApi.onOverlayGeometry(setMeasurement)
    const unsubscribeOpaque = window.controlsApi.onOverlayOpaque((opaque) => {
      setOverlayOpaque(opaque)
      // A desktop with no compositor reports this at every show; ask again only after a recovery.
      if (!opaque) setOpaqueDismissed(false)
    })

    void window.controlsApi
      .bootstrap()
      .then((payload) => {
        setMeasurement((current) => current ?? payload.geometry)
        setSnapshot(payload.snapshot)
        setDocumentContent(payload.activeDocument)
        setStartupIssues(payload.startupIssues)
        setOverlayOpaque(payload.overlayOpaque)
        setStorageStatus(payload.storageStatus)
        setUnresolvedDocuments(payload.unresolvedDocuments)
      })
      .catch((error: unknown) => {
        setFatalError(error instanceof Error ? error.message : 'Controls failed to initialize')
      })
    void window.controlsApi
      .getPlatformInfo()
      .then(setPlatform)
      .catch((error: unknown) =>
        showToast(error instanceof Error ? error.message : 'Capability status could not be loaded'),
      )
    void window.controlsApi
      .getPresentationStatus()
      .then(setPresentation)
      .catch((error: unknown) =>
        showToast(error instanceof Error ? error.message : 'Capability status could not be loaded'),
      )
    void window.controlsApi
      .getHotkeyStatus()
      .then((status) => setFailedHotkeys(status.failed))
      .catch((error: unknown) =>
        showToast(error instanceof Error ? error.message : 'Capability status could not be loaded'),
      )

    return () => {
      unsubscribeClosing()
      unsubscribeUnresolved()
      confirmationRef.current?.resolve(false)
      unsubscribeSnapshot()
      unsubscribeDocument()
      unsubscribeProgress()
      unsubscribeGeometry()
      unsubscribeOpaque()
      unsubscribeHotkeys()
      unsubscribeStorage()
      unsubscribeStorageStatus()
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [])

  useEffect(() => {
    const onUnhandled = (event: PromiseRejectionEvent) => {
      event.preventDefault()
      showToast(event.reason instanceof Error ? event.reason.message : 'The action could not be completed')
    }
    window.addEventListener('unhandledrejection', onUnhandled)
    const preventDefault = (event: DragEvent) => event.preventDefault()
    document.addEventListener('dragover', preventDefault)
    return () => {
      document.removeEventListener('dragover', preventDefault)
      window.removeEventListener('unhandledrejection', onUnhandled)
    }
  }, [])

  if (fatalError) {
    return (
      <main className="fatal-screen">
        <h1>Teleprompt could not start</h1>
        <p>{fatalError}</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          Retry
        </button>
      </main>
    )
  }
  if (!snapshot)
    return (
      <div className="controls controls--loading" role="status">
        Loading workspace…
      </div>
    )

  const metadata = snapshot.documents.find((item) => item.id === snapshot.activeDocumentId) ?? null
  const activeContent = documentContent
  const geometry =
    measurement &&
    measurement.documentId === metadata?.id &&
    measurement.revision === metadata.revision &&
    measurement.bannerMode === snapshot.bannerMode
      ? measurement
      : null
  const wordCount = activeContent ? derivedContent.wordCount : 0
  const rendersMarkdown =
    !snapshot.bannerMode &&
    shouldRenderMarkdown(derivedContent.visible.length, snapshot.markdown, metadata?.format)
  const cues = derivedContent.cues.map((cue, index) => ({
    ...cue,
    position: geometry?.cuePositions[index] ?? cue.position,
  }))
  const nextCue = cues.findIndex((cue) => cue.position > snapshot.scrollPosition + 0.001)
  const currentCue = nextCue < 0 ? cues.length - 1 : nextCue - 1
  const openRun = () => {
    menu.current?.close()
    setSection('Run')
  }

  const patch = (value: PreferencePatch) => {
    void window.controlsApi.updatePreferences(value).catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : 'Unable to update preferences')
    })
  }

  const askConfirm = (request: Omit<ConfirmRequest, 'resolve'>) => {
    if (confirmationBusy.current) return Promise.resolve(false)
    confirmationBusy.current = true
    return new Promise<boolean>((resolve) => {
      const next = {
        ...request,
        resolve: (value: boolean) => {
          confirmationBusy.current = false
          confirmationRef.current = null
          resolve(value)
        },
      }
      confirmationRef.current = next
      setConfirmRequest(next)
    })
  }

  const selectDocument = (id: string) =>
    perform(async () => {
      await window.controlsApi.selectDocument(id)
      openRun()
    })

  const removeDocument = (item: DocumentMeta) =>
    perform(async () => {
      const result = await window.controlsApi.removeDocument(item.id)
      if (!result.ok) showToast(`Could not remove ${item.name}: ${result.reason}`)
    })

  const openFiles = () =>
    perform(async () => {
      openRun()
      const result = await window.controlsApi.openFiles()
      if (result.errors.length)
        showToast(result.errors.map((item) => `${item.name}: ${item.error}`).join(' • '), 8000)
    })

  const openDropped = (files: File[]) =>
    perform(async () => {
      if (files.length) openRun()
      const errors: string[] = []
      for (const file of files) {
        const result = await window.controlsApi.openDroppedFile(file)
        if (!result.ok) errors.push(`${file.name}: ${result.error}`)
      }
      if (errors.length) showToast(errors.join(' • '), 8000)
    })

  const reloadDocument = () =>
    perform(async () => {
      if (!metadata?.sourcePath) return
      const result = await window.controlsApi.reloadDocument(metadata.id)
      if (!result.ok) showToast(`Reload failed: ${result.reason}`)
    })

  const armClicker = (enabled: boolean) =>
    perform(async () => {
      const { failed } = await window.controlsApi.setClickerArmed(enabled)
      if (failed.length) showToast(`Clicker off. Could not register ${failed.join(', ')}.`)
      else setToast(null)
    })
  const playLabel = snapshot.playing
    ? 'Pause'
    : !snapshot.overlayVisible
      ? snapshot.scrollPosition > 0 && snapshot.scrollPosition < 1
        ? 'Show and resume'
        : 'Show and play'
      : snapshot.scrollPosition >= 1
        ? 'Replay'
        : 'Play'
  const navigation = (
    <nav className="nav" aria-label="Views">
      {sections.map((name) => (
        <button
          type="button"
          key={name}
          aria-pressed={name === section}
          onClick={() => {
            menu.current?.close()
            setSection(name)
          }}
        >
          {name}
        </button>
      ))}
    </nav>
  )
  const playlist = (
    <aside className="sidebar" aria-label="Script library">
      <div className="sidebar__header">
        <strong>Playlist</strong>
        <button type="button" className="btn btn--primary" onClick={() => void openFiles()}>
          Open…
        </button>
      </div>
      <div className="sidebar__list">
        {snapshot.documents.length === 0 && (
          <p className="empty-state">Open a document or drop one here to start reading.</p>
        )}
        {snapshot.documents.map((item) => (
          <div key={item.id} className={`file ${item.id === metadata?.id ? 'file--active' : ''}`}>
            <button
              type="button"
              className="file__select"
              aria-current={item.id === metadata?.id ? 'true' : undefined}
              onClick={() => void selectDocument(item.id)}
              title={item.sourcePath ?? item.name}
            >
              <span className="file__name">
                {item.name}
                {snapshot.documents.some((other) => other.id !== item.id && other.name === item.name) && (
                  <small>{item.sourcePath?.split('/').slice(0, -1).join('/') || 'Recovery draft'}</small>
                )}
              </span>
              {item.dirty && (
                <span className="file__dirty" title="Recovered script">
                  ●
                </span>
              )}
            </button>
            <button
              type="button"
              className="file__remove"
              aria-label={`Remove ${item.name}`}
              onClick={() => void removeDocument(item)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      {unresolvedDocuments.length > 0 && (
        <section aria-label="Unavailable scripts">
          <h2 className="sidebar__section-title">Unavailable scripts</h2>
          {unresolvedDocuments.map((item) => (
            <div key={item.id} className="file">
              <span className="file__name" title={item.sourcePath ?? item.name}>
                {item.name}
              </span>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  perform(async () => {
                    const result = await window.controlsApi.reloadDocument(item.id)
                    if (!result.ok) showToast(`Retry failed: ${result.reason}`)
                  })
                }
              >
                Retry
              </button>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  perform(async () => {
                    const result = await window.controlsApi.removeDocument(item.id)
                    if (!result.ok) showToast(`Remove failed: ${result.reason}`)
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
        </section>
      )}
      {cues.length > 0 && (
        <section className="playlist-cues" aria-label="Cue points">
          <h2 className="cap">Cue points</h2>
          <div className="cues">
            {cues.map((cue) => (
              <button
                type="button"
                key={cue.index}
                className="cue"
                aria-current={cue.index === currentCue ? 'step' : undefined}
                disabled={!geometry}
                onClick={() => {
                  openRun()
                  void perform(() => window.controlsApi.seek(cue.position))
                }}
              >
                <span className="cue__num">#{cue.index + 1}</span>
                <span className="cue__name">
                  {cue.index === currentCue ? 'Now · ' : cue.index === nextCue ? 'Next · ' : ''}
                  {cue.name}
                </span>
                <span className="cue__pct">{(cue.position * 100).toFixed(0)}%</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {snapshot.recentFiles.length > 0 && (
        <details className="recent">
          <summary>Recent files</summary>
          {snapshot.recentFiles.slice(0, 6).map((path) => (
            <button
              type="button"
              key={path}
              className="recent__item"
              title={path}
              onClick={() =>
                perform(async () => {
                  openRun()
                  const result = await window.controlsApi.openRecent(path)
                  if (!result.ok) showToast(`${fileName(path)}: ${result.error}`)
                })
              }
            >
              {fileName(path)}
            </button>
          ))}
        </details>
      )}
      <div className="saved" aria-label="Playlist and settings save status">
        {storageStatus.restoring ? (
          'Restoring scripts…'
        ) : storageStatus.lastPersistedAt === null ? (
          'No saved settings yet'
        ) : (
          <>
            Saved{' '}
            <time
              dateTime={new Date(storageStatus.lastPersistedAt).toISOString()}
              title={new Date(storageStatus.lastPersistedAt).toLocaleString()}
            >
              {new Date(storageStatus.lastPersistedAt).toLocaleTimeString()}
            </time>
          </>
        )}
      </div>
    </aside>
  )
  return (
    <>
      {closing && (
        <div className="banner-warn" role="status">
          Saving preferences and closing the workspace…
        </div>
      )}
      <div
        {...(closing ? { inert: '' } : {})}
        aria-busy={closing}
        className={`controls ${dragOver ? 'controls--drop' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={(event) => event.currentTarget === event.target && setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragOver(false)
          void openDropped(Array.from(event.dataTransfer.files))
        }}
      >
        {dragOver && <div className="drop-overlay">Drop scripts to import</div>}
        {toast && (
          <button type="button" className="toast" role="alert" onClick={() => setToast(null)}>
            {toast}
          </button>
        )}
        {confirmRequest && (
          <ConfirmDialog
            request={confirmRequest}
            onResolve={(value) => {
              confirmRequest.resolve(value)
              setConfirmRequest(null)
            }}
          />
        )}

        <header className="top">
          <h1 className="sidebar__title">Teleprompt</h1>
          {compact ? (
            <button
              className="btn menu-button"
              type="button"
              ref={menuButton}
              aria-haspopup="dialog"
              onClick={() => menu.current?.showModal()}
            >
              Menu
            </button>
          ) : (
            navigation
          )}
          <div className="status" role="status">
            <strong className={snapshot.playing ? 'playing' : ''}>
              {snapshot.playing ? 'Playing' : snapshot.scrollPosition >= 1 ? 'Finished' : 'Paused'}
            </strong>
            <button
              type="button"
              className="visibility"
              aria-pressed={snapshot.overlayVisible}
              onClick={() => perform(() => window.controlsApi.setOverlayVisible(!snapshot.overlayVisible))}
            >
              Overlay {snapshot.overlayVisible ? 'visible' : 'hidden'}
            </button>
            <span className={snapshot.clickerMode ? 'playing' : ''}>
              Clicker {snapshot.clickerMode ? 'armed' : 'off'}
            </span>
            {snapshot.drivePresentation && <span className="playing">Deck armed</span>}
          </div>
          <button type="button" className="visibility quit" title="Quit Teleprompt (Ctrl+Q)" onClick={() => void window.controlsApi.quit()}>
            Quit
          </button>
        </header>
        {compact ? (
          <dialog
            ref={menu}
            className="menu"
            aria-label="Views and playlist"
            onClose={() => menuButton.current?.focus()}
          >
            <button className="btn close" onClick={() => menu.current?.close()}>
              Close
            </button>
            {navigation}
            {playlist}
          </dialog>
        ) : (
          playlist
        )}
        <main className={section === 'Run' ? 'main' : 'main setup'}>
          <div className="notices">
            {startupIssues.length > 0 && (
              <div className="banner-warn" role="status">
                <strong>Recovery notice:</strong> {startupIssues.join(' • ')}
                <button
                  type="button"
                  className="banner-warn__close"
                  aria-label="Dismiss recovery notice"
                  onClick={() => setStartupIssues([])}
                >
                  ×
                </button>
              </div>
            )}
            {platform?.displayServer === 'wayland' && (
              <div className="banner-warn">
                Wayland may limit global shortcuts, screen-capture protection, and always-on-top behavior. XWayland
                is the supported presentation path for this release.
              </div>
            )}
            {overlayOpaque && !opaqueDismissed && (
              <div role="alert" className="banner-warn">
                The overlay cannot be see-through: no desktop compositor was running when it opened. Turn
                compositing back on, then retry.
                <button
                  type="button"
                  className="btn"
                  onClick={() => void perform(() => window.controlsApi.recreateOverlay())}
                >
                  Retry transparency
                </button>
                <button
                  type="button"
                  className="banner-warn__close"
                  aria-label="Dismiss transparency notice"
                  onClick={() => setOpaqueDismissed(true)}
                >
                  ×
                </button>
              </div>
            )}
            {failedHotkeys.length > 0 && (
              <div role="alert" className="banner-warn">
                Unavailable shortcuts · {failedHotkeys.join(', ')}
              </div>
            )}
          </div>
          {section === 'Run' ? (
            activeContent ? (
              <section className="script-preview" aria-label="Script preview">
                <div className="meta">
                  <h2 title={metadata?.sourcePath ?? metadata?.name}>{metadata?.name}</h2>
                  <button
                    type="button"
                    className="btn"
                    disabled={!metadata?.sourcePath}
                    onClick={() => void reloadDocument()}
                  >
                    Reload source
                  </button>
                </div>
                <div className="read">
                  <span className="cap">{rendersMarkdown ? 'Source text' : 'Script preview'}</span>
                  <span>{rendersMarkdown ? 'Read only · the overlay renders this as Markdown' : 'Read only'}</span>
                </div>
                {metadata?.dirty && <p className="form-hint">Recovered script · read only</p>}
                <pre tabIndex={0} aria-label="Read-only script text" dir="auto">
                  {derivedContent.visible.slice(0, 32_768)}
                </pre>
                {derivedContent.visible.length > 32_768 && (
                  <p className="form-hint">
                    Preview shows the first 32,768 characters. The overlay plays the full script.
                  </p>
                )}
              </section>
            ) : (
              <div className="welcome">
                <h2>Open a script to begin</h2>
                <p>Drop a document here or open a local file. Your source stays read only.</p>
                <button className="btn btn--primary" onClick={() => void openFiles()}>
                  Open script
                </button>
              </div>
            )
          ) : (
            <div className="panels" key={section}>
              {section === 'Appearance' && (
                <Appearance
                  snapshot={snapshot}
                  platform={platform}
                  patch={patch}
                  arrange={() => void perform(() => window.controlsApi.arrangeWindows())}
                />
              )}
              {section === 'Shortcuts' && (
                <>
                  <Panel title="Remote & presentation">
                    <Toggle
                      label="Arm Page Up/Down clicker"
                      checked={snapshot.clickerMode}
                      onChange={armClicker}
                      hint="These keys become global shortcuts while armed."
                    />
                    <Range
                      label="Step size"
                      value={snapshot.clickerStep}
                      min={0.01}
                      max={0.5}
                      step={0.01}
                      format={percent}
                      onChange={(clickerStep) => patch({ clickerStep })}
                    />
                    <Toggle
                      label="Drive focused presentation"
                      checked={snapshot.drivePresentation}
                      disabled={!presentation?.ok}
                      onChange={(enabled) => window.controlsApi.setPresentationArmed(enabled)}
                      hint={
                        presentation?.ok
                          ? 'Also sends Left/Right to the focused presentation window.'
                          : (presentation?.reason ?? 'Capability unavailable.')
                      }
                    />
                  </Panel>

                  <HotkeysPanel
                    bindings={snapshot.hotkeyBindings}
                    failed={failedHotkeys}
                    onUpdate={async (bindings: Record<HotkeyCommand, string>) => {
                      await window.controlsApi.updateHotkeys(bindings)
                      const status = await window.controlsApi.getHotkeyStatus()
                      setFailedHotkeys(status.failed)
                    }}
                  />
                </>
              )}
              {section === 'Preferences' && <SettingsPanel toast={showToast} confirm={askConfirm} />}
            </div>
          )}
        </main>
        {section === 'Run' && (
          <PacingPanel
            snapshot={snapshot}
            wordCount={wordCount}
            geometry={geometry}
            patch={patch}
            armClicker={armClicker}
          />
        )}
        <div className="transport" role="group" aria-label="Playback transport">
          <button
            type="button"
            className="btn btn--primary"
            disabled={!activeContent}
            onClick={() =>
              perform(async () => {
                const result = await window.controlsApi.togglePlayback()
                if (!result.ok) showToast(result.reason ?? 'Unable to start playback')
              })
            }
          >
            <span aria-hidden="true">{snapshot.playing ? 'Ⅱ' : '▶'}</span> {playLabel}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!activeContent}
            onClick={() => void perform(() => window.controlsApi.restartPlayback())}
          >
            Restart
          </button>
          <label className="sr-only" htmlFor="playback-position">
            Playback position
          </label>
          <input
            id="playback-position"
            className="scrub"
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={snapshot.scrollPosition}
            disabled={!activeContent}
            onChange={(event) => void perform(() => window.controlsApi.seek(Number(event.target.value)))}
          />
          <output className="transport__pos" htmlFor="playback-position">
            {(snapshot.scrollPosition * 100).toFixed(0)}%
          </output>
          <span className="shortcut">
            {snapshot.hotkeyBindings['play-pause'].replace('CommandOrControl', 'Ctrl').split('+').join(' + ')}
          </span>
        </div>
      </div>
    </>
  )
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`
}
