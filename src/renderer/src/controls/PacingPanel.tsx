import { useEffect, useState } from 'react'
import type { AppSnapshot } from '../../../shared/contracts'
import type { OverlayGeometry, PreferencePatch } from '../../../shared/ipc'
import { Range, Toggle } from './ui'

export function PacingPanel({
  snapshot,
  wordCount,
  geometry,
  patch,
  armClicker,
}: {
  snapshot: AppSnapshot
  wordCount: number
  geometry: OverlayGeometry | null
  armClicker: (enabled: boolean) => Promise<void>
  patch: (value: PreferencePatch) => void
}) {
  const range = geometry ? Math.max(0, geometry.textH - geometry.viewportH) : 0
  const duration = range > 0 ? range / Math.max(1, snapshot.scrollSpeed) : 0
  const currentWpm = duration > 0 ? (wordCount * 60) / duration : 0
  const [durationInput, setDurationInput] = useState('')
  const [wpmInput, setWpmInput] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setError(null)
    setDurationInput(
      snapshot.targetMode === 'duration' && snapshot.targetDurationSec
        ? formatDuration(snapshot.targetDurationSec)
        : '',
    )
    setWpmInput(
      snapshot.targetMode === 'wpm' && snapshot.targetWpm ? Math.round(snapshot.targetWpm).toString() : '',
    )
  }, [snapshot.targetMode, snapshot.targetDurationSec, snapshot.targetWpm])

  const commitDuration = () => {
    if (!durationInput.trim()) {
      if (snapshot.targetMode === 'duration') patch({ targetMode: null, targetDurationSec: null })
      setError(null)
      return
    }
    const value = parseDuration(durationInput)
    if (value === null || value < 1 || value > 36000) {
      setError('Enter 1 second to 10 hours as mm:ss, h:mm:ss or decimal minutes.')
      return
    }
    setError(null)
    patch({ targetMode: 'duration', targetDurationSec: value, targetWpm: null })
  }

  const commitWpm = () => {
    if (!wpmInput.trim()) {
      if (snapshot.targetMode === 'wpm') patch({ targetMode: null, targetWpm: null })
      setError(null)
      return
    }
    const value = Number(wpmInput)
    if (!Number.isFinite(value) || value < 20 || value > 2000) {
      setError('Target WPM must be between 20 and 2000.')
      return
    }
    setError(null)
    patch({ targetMode: 'wpm', targetWpm: value, targetDurationSec: null })
  }

  return (
    <aside className="right" aria-label="Run and pacing">
      <div className="time">
        <span className="cap">Time remaining</span>
        <strong className="digits">
          {range ? formatDuration(Math.ceil(duration * (1 - snapshot.scrollPosition))) : '–:––'}
        </strong>
        <span className="form-hint">
          {range
            ? `${wordCount.toLocaleString()} words · ${Math.round(currentWpm)} WPM`
            : wordCount
              ? 'Measuring script…'
              : 'No script loaded'}
        </span>
      </div>
      <div className="pace">
        <span className="cap">
          Pacing · {snapshot.targetMode === 'wpm' ? 'WPM' : snapshot.targetMode ? 'Time' : 'Manual'}
        </span>
        <Range
          label="Manual speed"
          value={snapshot.scrollSpeed}
          min={1}
          max={snapshot.scrollSpeed > 400 ? 2000 : 400}
          step={1}
          // Operators pace in words per minute; pixels per second is the fallback before measurement.
          format={(value) =>
            range > 0 && wordCount > 0
              ? `${Math.round((wordCount * 60 * value) / range)} WPM`
              : `${Math.round(value)} px/s`
          }
          onChange={(scrollSpeed) => {
            setError(null)
            patch({ scrollSpeed })
          }}
        />
        <div className="targets">
          <div className="row">
            <label htmlFor="target-duration">Target time</label>
            <input
              id="target-duration"
              type="text"
              placeholder="mm:ss"
              value={durationInput}
              onChange={(event) => setDurationInput(event.target.value)}
              onBlur={commitDuration}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            />
          </div>
          <div className="row">
            <label htmlFor="target-wpm">Target WPM</label>
            <input
              id="target-wpm"
              type="number"
              min={20}
              max={2000}
              value={wpmInput}
              onChange={(event) => setWpmInput(event.target.value)}
              onBlur={commitWpm}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            />
          </div>
        </div>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        {range > 0 &&
        ((snapshot.targetMode === 'duration' &&
          snapshot.targetDurationSec &&
          Math.abs(snapshot.targetDurationSec - duration) > 0.5) ||
          (snapshot.targetMode === 'wpm' &&
            snapshot.targetWpm &&
            Math.abs(snapshot.targetWpm - currentWpm) > 0.5)) ? (
          <p role="status" className="inline-error">
            Speed limit reached. Showing actual pace.
          </p>
        ) : null}
        {snapshot.targetMode && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => patch({ targetMode: null, targetDurationSec: null, targetWpm: null })}
          >
            Clear {snapshot.targetMode === 'wpm' ? 'WPM' : 'time'} target
          </button>
        )}
      </div>
      <div className="switches">
        <span className="cap">Playback</span>
        <Toggle
          label="Countdown before play"
          checked={snapshot.countdownEnabled}
          onChange={(countdownEnabled) => patch({ countdownEnabled })}
        />
        {snapshot.countdownEnabled && (
          <Range
            label="Countdown"
            value={snapshot.countdownSeconds}
            min={1}
            max={10}
            step={1}
            disabled={!snapshot.countdownEnabled}
            format={(value) => `${value}s`}
            onChange={(countdownSeconds) => patch({ countdownSeconds })}
          />
        )}
        <Toggle label="Arm Page Up/Down clicker" checked={snapshot.clickerMode} onChange={armClicker} />
        <Toggle
          label="Show chronometer"
          checked={snapshot.showChronometer}
          onChange={(showChronometer) => patch({ showChronometer })}
        />
      </div>
    </aside>
  )
}

function parseDuration(input: string): number | null {
  const value = input.trim()
  const hms = value.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/)
  if (hms) {
    const [, hours, minutes, seconds] = hms
    const result = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
    return Number(minutes) < 60 && Number(seconds) < 60 && result > 0 ? result : null
  }
  const ms = value.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/)
  if (ms) {
    const result = Number(ms[1]) * 60 + Number(ms[2])
    return Number(ms[2]) < 60 && result > 0 ? result : null
  }
  const minutes = Number(value)
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : null
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remainder = total % 60
  return hours > 0
    ? `${hours}:${minutes.toString().padStart(2, '0')}:${remainder.toString().padStart(2, '0')}`
    : `${minutes.toString().padStart(2, '0')}:${remainder.toString().padStart(2, '0')}`
}
