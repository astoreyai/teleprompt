import { MIN_OPACITY, type AppSnapshot } from '../../../shared/contracts'
import type { PlatformInfo, PreferencePatch } from '../../../shared/ipc'
import type { BannerPosition } from '../../../shared/types'
import { Panel, Range, Toggle } from './ui'

const DISPLAY_FAMILIES = [
  ['Inter, system-ui, sans-serif', 'Inter / System'],
  ['Georgia, serif', 'Georgia'],
  ['ui-monospace, monospace', 'Monospace'],
  ["'Helvetica Neue', Arial, sans-serif", 'Helvetica'],
  ["'Times New Roman', serif", 'Times'],
  ['OpenDyslexic, sans-serif', 'OpenDyslexic'],
] as const

const percent = (value: number) => Math.round(value * 100) + '%'

export function Appearance({
  snapshot,
  platform,
  patch,
  arrange,
}: {
  snapshot: AppSnapshot
  platform: PlatformInfo | null
  patch: (value: PreferencePatch) => void
  arrange: () => void
}) {
  return (
    <>
      <Panel title="Display">
        <Range
          label="Overlay opacity"
          value={snapshot.opacity}
          min={MIN_OPACITY}
          max={1}
          step={0.01}
          format={percent}
          onChange={(opacity) => patch({ opacity })}
        />
        <Range
          label="Background dim"
          value={snapshot.bgDim}
          min={0}
          max={1}
          step={0.01}
          format={percent}
          onChange={(bgDim) => patch({ bgDim })}
        />
        <p className="form-hint">
          Overlay opacity fades the text and background together. Background dim darkens only the area behind the
          text; at 0% the desktop shows through.
        </p>
        <Range
          label="Eye-line"
          value={snapshot.eyeLinePosition}
          min={0.05}
          max={0.95}
          step={0.01}
          format={percent}
          onChange={(eyeLinePosition) => patch({ eyeLinePosition })}
        />
      </Panel>

      <Panel title="Typography">
        <Range
          label="Font size"
          value={snapshot.fontSize}
          min={16}
          max={140}
          step={1}
          format={(value) => `${value}px`}
          onChange={(fontSize) => patch({ fontSize })}
        />
        <div className="row">
          <label htmlFor="font-family">Family</label>
          <select
            id="font-family"
            value={snapshot.fontFamily}
            onChange={(event) => patch({ fontFamily: event.target.value })}
          >
            {DISPLAY_FAMILIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="row">
          <label htmlFor="font-color">Color</label>
          <input
            id="font-color"
            type="color"
            className="color-input"
            value={snapshot.fontColor}
            onChange={(event) => patch({ fontColor: event.target.value })}
          />
          <code className="color-value">{snapshot.fontColor}</code>
        </div>
        <Toggle
          label="Drop shadow"
          checked={snapshot.textShadow}
          onChange={(textShadow) => patch({ textShadow })}
        />
        <Toggle
          label="Force Markdown"
          checked={snapshot.markdown}
          onChange={(markdown) => patch({ markdown })}
          hint="Markdown files render automatically; enable this for other document types."
        />
      </Panel>

      <Panel title="Layout">
        <Toggle
          label="Banner / lower-third"
          checked={snapshot.bannerMode}
          onChange={(bannerMode) => patch({ bannerMode })}
        />
        <div className="row">
          <label htmlFor="banner-edge">Banner edge</label>
          <select
            id="banner-edge"
            disabled={!snapshot.bannerMode}
            value={snapshot.bannerPosition}
            onChange={(event) => patch({ bannerPosition: event.target.value as BannerPosition })}
          >
            <option value="top">Top</option>
            <option value="bottom">Bottom</option>
          </select>
        </div>
        <Toggle
          label="Show eye-line"
          checked={snapshot.showEyeLine}
          onChange={(showEyeLine) => patch({ showEyeLine })}
        />
        <Toggle label="Focus mask" checked={snapshot.focusMode} onChange={(focusMode) => patch({ focusMode })} />
        <Toggle
          label="Mirror horizontally"
          checked={snapshot.mirrorH}
          onChange={(mirrorH) => patch({ mirrorH })}
          hint="For beam-splitter rigs."
        />
        <Toggle label="Mirror vertically" checked={snapshot.mirrorV} onChange={(mirrorV) => patch({ mirrorV })} />
      </Panel>

      <Panel title="Overlay behavior">
        <button className="btn" onClick={arrange}>
          Arrange windows
        </button>
        <Toggle
          label="Click-through"
          checked={snapshot.clickThrough}
          onChange={(clickThrough) => patch({ clickThrough })}
          hint="Mouse input passes to the application below."
        />
        <Toggle
          label="Hide from screen capture"
          checked={snapshot.hideFromCapture}
          disabled={platform ? !platform.contentProtectionSupported : false}
          onChange={(hideFromCapture) => patch({ hideFromCapture })}
          hint={
            platform && !platform.contentProtectionSupported
              ? 'Electron does not support this on Linux.'
              : 'Requests capture protection from the operating system.'
          }
        />
        <Toggle
          label="Stay above fullscreen apps"
          checked={snapshot.aboveFullscreen}
          disabled={platform?.platform !== 'linux'}
          onChange={(aboveFullscreen) => patch({ aboveFullscreen })}
          hint="Linux notification-window mode; compositor support varies."
        />
      </Panel>

      <Panel title="Cue points">
        <Toggle
          label="Show cue HUD"
          checked={snapshot.showCueHud}
          onChange={(showCueHud) => patch({ showCueHud })}
        />
        <p className="form-hint">
          Add <code>[[CUE: name]]</code> in your source file, then reload it. Ctrl+Alt+1–9 jumps to the first nine
          cues.
        </p>
      </Panel>
    </>
  )
}
