import { useLayoutEffect, useRef, useState } from 'react'
import type { DocumentContent, OverlaySnapshot } from '../../../shared/contracts'
import { PlaybackCheckpointGate } from '../shared/checkpoint-gate'

export function usePlayback(
  snapshot: OverlaySnapshot,
  content: DocumentContent | null,
  travel: React.MutableRefObject<number>,
  move: (position: number) => void,
) {
  const live = useRef({ snapshot, move })
  const position = useRef(snapshot.scrollPosition)
  const elapsed = useRef(0)
  const [reading, setReading] = useState({ position: position.current, elapsed: 0 })
  const [countdown, setCountdown] = useState<number | null>(null)
  const gate = useRef(new PlaybackCheckpointGate(250, 0.05))

  useLayoutEffect(() => {
    live.current = { snapshot, move }
  })
  useLayoutEffect(() => {
    elapsed.current = 0
  }, [content?.id, content?.revision])
  useLayoutEffect(() => {
    gate.current.reset()
    position.current = snapshot.scrollPosition
    if (position.current === 0) elapsed.current = 0
    setReading({ position: position.current, elapsed: elapsed.current })
    move(position.current)
  }, [
    content?.id,
    content?.revision,
    snapshot.playbackSessionId,
    snapshot.seekGeneration,
    snapshot.playing,
    snapshot.playing ? null : snapshot.scrollPosition,
  ])

  useLayoutEffect(() => {
    const sessionId = snapshot.playbackSessionId
    if (!snapshot.playing || !sessionId || !content) {
      setCountdown(null)
      return
    }
    const delay = snapshot.countdownEnabled && position.current === 0 ? snapshot.countdownSeconds : 0
    const start = performance.now() + delay * 1000
    let shown = delay
    setCountdown(delay || null)
    let previous = 0
    let frame: number
    const tick = (now: number) => {
      const remaining = Math.max(0, Math.ceil((start - now) / 1000))
      if (shown !== remaining) {
        shown = remaining
        setCountdown(remaining || null)
      }
      if (remaining || document.hidden || travel.current <= 0) {
        previous = 0
      } else if (!previous) {
        previous = now
      } else {
        const current = live.current.snapshot
        const seconds = Math.max(0, now - previous) / 1000
        previous = now
        elapsed.current += seconds
        const next = Math.min(1, position.current + (current.scrollSpeed * seconds) / travel.current)
        position.current = next
        live.current.move(next)
        const terminal = next >= 1
        if (gate.current.shouldSend({ now, position: next, terminal })) {
          setReading({ position: next, elapsed: elapsed.current })
          void window.overlayApi
            .checkpoint({
              sessionId,
              documentId: content.id,
              revision: content.revision,
              seekGeneration: current.seekGeneration,
              position: next,
              terminal,
            })
            .catch(() => undefined)
        }
        if (terminal) return
      }
      frame = requestAnimationFrame(tick)
    }
    const resetFrame = () => {
      previous = 0
    }
    document.addEventListener('visibilitychange', resetFrame)
    frame = requestAnimationFrame(tick)
    return () => {
      document.removeEventListener('visibilitychange', resetFrame)
      cancelAnimationFrame(frame)
    }
  }, [snapshot.playing, snapshot.playbackSessionId, content?.id, content?.revision])

  return { position, reading, countdown }
}
