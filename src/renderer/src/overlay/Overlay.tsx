import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { parseCues, stripCues, type Cue } from '../../../shared/cues'
import type { DocumentContent, OverlaySnapshot } from '../../../shared/contracts'
import { countWords } from '../../../shared/text'
import { usePlayback } from './use-playback'
import { useDocumentPair } from '../shared/use-document'
import { shouldRenderMarkdown } from '../shared/render-policy'

marked.setOptions({ gfm: true, breaks: true, async: false })

type ResizeEdge = 'se' | 'sw' | 'ne' | 'nw' | 'n' | 's' | 'e' | 'w'

function useWindowGesture(edge?: ResizeEdge) {
  const cleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanup.current?.(), [])
  return (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    cleanup.current?.()
    event.preventDefault()
    event.stopPropagation()
    const element = event.currentTarget
    const pointerId = event.pointerId
    element.setPointerCapture(pointerId)
    const safe = (operation: Promise<void>) => {
      void operation.catch(() => finish())
    }
    const onMove = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      safe(
        edge
          ? window.overlayApi.resizeUpdate(next.screenX, next.screenY)
          : window.overlayApi.dragUpdate(next.screenX, next.screenY),
      )
    }
    const finish = () => {
      if (cleanup.current !== finish) return
      cleanup.current = null
      element.removeEventListener('pointermove', onMove)
      element.removeEventListener('pointerup', onEnd)
      element.removeEventListener('pointercancel', onEnd)
      element.removeEventListener('lostpointercapture', finish)
      window.removeEventListener('blur', finish)
      if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId)
      void (edge ? window.overlayApi.resizeEnd() : window.overlayApi.dragEnd()).catch(() => undefined)
    }
    const onEnd = (next: PointerEvent) => {
      if (next.pointerId === pointerId) finish()
    }
    cleanup.current = finish
    element.addEventListener('pointermove', onMove)
    element.addEventListener('pointerup', onEnd)
    element.addEventListener('pointercancel', onEnd)
    element.addEventListener('lostpointercapture', finish)
    window.addEventListener('blur', finish)
    safe(
      edge
        ? window.overlayApi.resizeStart(event.screenX, event.screenY, edge)
        : window.overlayApi.dragStart(event.screenX, event.screenY),
    )
  }
}

function useWindowDrag() {
  return useWindowGesture()
}
function useWindowResize(edge: ResizeEdge) {
  return useWindowGesture(edge)
}

function renderMarkdown(source: string): string {
  try {
    return DOMPurify.sanitize(marked.parse(source) as string, { USE_PROFILES: { html: true } })
  } catch {
    return DOMPurify.sanitize(source, { USE_PROFILES: { html: true } })
  }
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--'
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)
    .toString()
    .padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}`
}

function MiniTransport({ snapshot }: { snapshot: OverlaySnapshot }) {
  return (
    <div className="overlay__mini" aria-label="Playback controls">
      <button
        className="overlay__btn"
        title={snapshot.playing ? 'Pause' : snapshot.scrollPosition === 1 ? 'Replay' : 'Play'}
        aria-label={snapshot.playing ? 'Pause' : snapshot.scrollPosition === 1 ? 'Replay' : 'Play'}
        onClick={() => void window.overlayApi.togglePlayback()}
      >
        {snapshot.playing ? '⏸' : '▶'}
      </button>
      <button
        className="overlay__btn"
        title="Open controls"
        aria-label="Open controls window"
        onClick={() => void window.overlayApi.focusControls()}
      >
        ⚙
      </button>
    </div>
  )
}

function CueHud({
  cues,
  scrollPosition,
}: {
  cues: { name: string; position: number; index: number }[]
  scrollPosition: number
}) {
  const upcomingIndex = cues.findIndex((cue) => cue.position > scrollPosition + 0.001)
  const currentIndex = upcomingIndex === -1 ? cues.length - 1 : Math.max(0, upcomingIndex - 1)
  const visible = cues.slice(Math.max(0, currentIndex - 1), currentIndex + 4)
  return (
    <div className="cue-hud" aria-label="Cue points">
      {visible.map((cue) => {
        const current = cue.index === currentIndex && upcomingIndex !== 0
        const past = cue.position <= scrollPosition && !current
        return (
          <div
            key={cue.index}
            className={`cue-hud__row ${current ? 'cue-hud__row--current' : ''} ${past ? 'cue-hud__row--past' : ''}`}
          >
            <span className="cue-hud__num">{cue.index + 1}</span>
            <span className="cue-hud__name">{cue.name}</span>
          </div>
        )
      })}
    </div>
  )
}

export function Overlay() {
  const { snapshot, documentContent, setSnapshot, setDocumentContent } = useDocumentPair<OverlaySnapshot>()
  const [startupError, setStartupError] = useState<string | null>(null)

  useEffect(() => {
    const unsubscribeSnapshot = window.overlayApi.onSnapshot(setSnapshot)
    const unsubscribeDocument = window.overlayApi.onActiveDocument(setDocumentContent)
    void window.overlayApi
      .bootstrap()
      .then((payload) => {
        setSnapshot(payload.snapshot)
        setDocumentContent(payload.activeDocument)
        setStartupError(
          payload.hasStartupIssues ? 'Some documents could not be restored. Open Controls for details.' : null,
        )
      })
      .catch((error: unknown) => {
        setStartupError(error instanceof Error ? error.message : 'Overlay failed to initialize')
      })
    return () => {
      unsubscribeSnapshot()
      unsubscribeDocument()
    }
  }, [])

  if (!snapshot) {
    return startupError ? <div className="overlay__fatal">{startupError}</div> : null
  }
  return <Reader snapshot={snapshot} content={documentContent} startupError={startupError} />
}

// Map markers to their rendered positions. Never interpolate user-provided cue
// names into HTML. Markdown still passes through the normal sanitizer.
function withAnchors(display: string, cues: Cue[]) {
  const parts: string[] = []
  let offset = 0
  for (const cue of cues) {
    parts.push(display.slice(offset, cue.charPos), `<span data-cue-index="${cue.index}"></span>`)
    offset = cue.charPos
  }
  parts.push(display.slice(offset))
  return parts.join('')
}

// A marker can sit on a blank line before a heading. Land on the first
// printable character, even when Markdown split the text into several nodes.
function cueRect(body: HTMLElement, marker: Element | null, offset: number) {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  if (marker) walker.currentNode = marker
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text
    while (offset < text.length && /\s/.test(text.data[offset])) offset++
    if (offset < text.length) {
      const range = document.createRange()
      range.setStart(text, offset)
      range.setEnd(text, offset + 1)
      const rect = range.getBoundingClientRect()
      if (rect.height) return rect
    }
    offset = 0
  }
  return undefined
}

function Reader({
  snapshot,
  content,
  startupError,
}: {
  snapshot: OverlaySnapshot
  content: DocumentContent | null
  startupError: string | null
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const travel = useRef(0)
  const origin = useRef(0)
  const distance = useRef(0)
  const [geometry, setGeometry] = useState({ range: 0, line: 0, half: 0, cues: [] as number[] })
  const banner = snapshot.bannerMode
  const script = useMemo(() => {
    const source = content?.content ?? ''
    const cues = parseCues(source)
    const display = stripCues(source)
    const markdown =
      !banner && shouldRenderMarkdown(display.length, snapshot.markdown, snapshot.activeDocumentMeta?.format)
    const html = markdown ? renderMarkdown(withAnchors(display, cues)) : null
    const flat = banner ? display.replace(/\s+/g, ' ').trim() : display
    // Collapse spaces in one forward pass, including runs that cross a cue.
    let input = 0
    let output = 0
    let space = false
    const offsets = cues.map((cue) => {
      if (!banner) return cue.charPos
      while (input < cue.charPos) {
        if (/\s/.test(display[input++])) space = output > 0
        else {
          output += space ? 2 : 1
          space = false
        }
      }
      return output + Number(space)
    })
    return { text: flat, html, offsets, cues, words: countWords(display) }
  }, [content?.content, snapshot.activeDocumentMeta?.format, banner, snapshot.markdown])

  const move = (position: number) => {
    if (!text.current) return
    const value = origin.current - distance.current * position
    text.current.style.transform = banner ? `translateX(${value}px)` : `translateY(${value}px)`
  }
  const { reading, position, countdown } = usePlayback(snapshot, content, travel, move)
  const { mirrorH, mirrorV, eyeLinePosition, fontSize, fontFamily } = snapshot
  const linePixels = fontSize * 1.4

  useLayoutEffect(() => {
    const field = viewport.current
    const body = text.current
    if (!field || !body || !content) {
      travel.current = 0
      return
    }
    const measure = () => {
      const height = field.clientHeight
      const width = field.clientWidth
      const lineHeight = parseFloat(getComputedStyle(body).lineHeight) || linePixels
      const half = Math.min(height / 2, lineHeight / 2)
      const line = Math.max(half, Math.min(height - half, height * eyeLinePosition))
      distance.current = banner ? body.scrollWidth + width : Math.max(0, body.scrollHeight - height)
      // A single-line script stays centered for one line of reading time.
      const range = Math.max(Math.round(lineHeight), distance.current)
      travel.current = range
      origin.current = banner ? width : 0
      move(position.current)
      const rect = body.getBoundingClientRect()
      const cuePositions = script.cues.map((cue, index) => {
        const marker = script.html ? body.querySelector(`[data-cue-index="${index}"]`) : null
        if (script.html && !marker) return cue.position
        const anchor = cueRect(body, marker, marker ? 0 : script.offsets[index])
        if (!anchor) return 0.999
        const x = mirrorH ? rect.right - anchor.right : anchor.left - rect.left
        const y = mirrorV ? rect.bottom - anchor.bottom : anchor.top - rect.top
        const target = banner ? x + width / 2 : y + (anchor.height || lineHeight) / 2 - line
        return Math.min(0.999, Math.max(0, target / range))
      })
      setGeometry({ range, line, half, cues: cuePositions })
      void window.overlayApi
        .reportGeometry({
          textH: banner ? range : range + height,
          viewportH: banner ? 0 : height,
          documentId: content.id,
          revision: content.revision,
          bannerMode: banner,
          cuePositions,
        })
        .catch(() => undefined)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(field)
    observer.observe(body)
    return () => observer.disconnect()
  }, [content?.id, content?.revision, banner, script, fontSize, fontFamily, mirrorH, mirrorV, eyeLinePosition])

  const drag = useWindowDrag()
  const resizeSE = useWindowResize('se')
  const resizeSW = useWindowResize('sw')
  const resizeNE = useWindowResize('ne')
  const resizeNW = useWindowResize('nw')
  const total = geometry.range / snapshot.scrollSpeed
  const remaining = (1 - reading.position) * total
  const cues = script.cues.map((cue, i) => ({ ...cue, position: geometry.cues[i] ?? cue.position }))
  const style = { fontSize, fontFamily, color: snapshot.fontColor }
  const background = `rgba(0,0,0,${snapshot.bgDim})`
  const transform = `scale(${mirrorH ? -1 : 1}, ${mirrorV ? -1 : 1})`
  const empty = <div className="overlay__placeholder">{startupError ?? 'Open a script in Controls'}</div>
  return (
    <div className={banner ? 'overlay overlay--banner' : 'overlay'}>
      <div className="overlay__drag">
        <div className="overlay__drag-grip" onPointerDown={drag} title="Drag to move the overlay" />
        <MiniTransport snapshot={snapshot} />
      </div>
      <div className="overlay__resize overlay__resize--se" onPointerDown={resizeSE} />
      <div className="overlay__resize overlay__resize--sw" onPointerDown={resizeSW} />
      <div className="overlay__resize overlay__resize--ne" onPointerDown={resizeNE} />
      <div className="overlay__resize overlay__resize--nw" onPointerDown={resizeNW} />
      {banner ? (
        <div
          ref={viewport}
          className={`banner ${snapshot.textShadow ? 'banner--shadow' : ''}`}
          style={{ ...style, [snapshot.bannerPosition]: 0, background, transform }}
        >
          {content ? (
            <div ref={text} className="banner__text" dir="auto">
              {script.text}
            </div>
          ) : (
            empty
          )}
        </div>
      ) : (
        <div ref={viewport} className="overlay__viewport" style={{ transform, background }}>
          {content ? (
            <div
              ref={text}
              dir="auto"
              style={{
                ...style,
                // Apply eye-line spacing before measuring so large scripts lay out once.
                lineHeight: `${linePixels}px`,
                paddingTop: `clamp(0px, calc(${100 * eyeLinePosition}vh - ${linePixels / 2}px), 100vh - ${linePixels}px)`,
                paddingBottom: `clamp(0px, calc(${100 * (1 - eyeLinePosition)}vh - ${linePixels / 2}px), 100vh - ${linePixels}px)`,
              }}
              className={`overlay__text ${snapshot.textShadow ? 'overlay__text--shadow' : ''} ${script.html ? 'overlay__text--md' : ''}`}
              {...(script.html ? { dangerouslySetInnerHTML: { __html: script.html } } : { children: script.text })}
            />
          ) : (
            empty
          )}
          {snapshot.focusMode && content && (
            <>
              <div className="overlay__focus-mask" style={{ top: 0, height: geometry.line - geometry.half }} />
              <div className="overlay__focus-mask" style={{ top: geometry.line + geometry.half, bottom: 0 }} />
            </>
          )}
          {snapshot.showEyeLine && content && <div className="overlay__eyeline" style={{ top: geometry.line }} />}
        </div>
      )}
      {countdown !== null && <div className="overlay__countdown">{countdown}</div>}
      {snapshot.showCueHud && cues.length > 0 && <CueHud cues={cues} scrollPosition={reading.position} />}
      {snapshot.showChronometer && content && total > 0 && (
        <div
          className="chrono chrono--corner"
          aria-live="off"
          style={banner && snapshot.bannerPosition === 'bottom' ? { bottom: 'auto', top: 32 } : undefined}
        >
          <span>⏱ {formatTime(reading.elapsed)}</span>
          <span title="Estimated time to end">→ {formatTime(Math.ceil(remaining))}</span>
          <span>{Math.round((script.words * 60) / total)} wpm</span>
        </div>
      )}
    </div>
  )
}
