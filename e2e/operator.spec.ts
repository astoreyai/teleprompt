import { expect, test, type Page } from '@playwright/test'
import { createRequire } from 'node:module'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { launch, recoveredSurface, surface, stop, readme } from './harness.js'

function native(...args: string[]) {
  if (!process.env.DISPLAY || process.env.DISPLAY !== process.env.TELEPROMPT_TEST_DISPLAY)
    throw new Error('Requires isolated X11 test display')
  return execFileSync('xdotool', args, { encoding: 'utf8', timeout: 5000 }).trim()
}

async function run(check: (controls: Page, overlay: Page, directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'teleprompt-operator-'))
  const app = await launch(directory, [resolve('test/fixtures/public/nasa-atom-alaska.srt')])
  try {
    const controls = await surface(app, 'controls')
    const overlay = await surface(app, 'overlay')
    await expect(overlay.locator('.overlay__text')).toContainText('NASA')
    await check(controls, overlay, directory)
  } finally {
    await stop(app)
    await rm(directory, { recursive: true, force: true })
  }
}

const snapshot = async (page: Page) => (await page.evaluate(() => window.controlsApi.bootstrap())).snapshot
const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

test('native first click reaches Play, hiding pauses and compact controls remain reachable', () =>
  run(async (c) => {
    const point = await c.getByRole('button', { name: 'Play', exact: true }).evaluate((button) => {
      const rect = button.getBoundingClientRect()
      return [
        screenX + rect.x + rect.width / 2,
        screenY + outerHeight - innerHeight + rect.y + rect.height / 2,
      ].map(Math.round)
    })
    native('mousemove', ...point.map(String), 'click', '1')
    await expect.poll(async () => (await snapshot(c)).scrollPosition).toBeGreaterThan(0)
    native('key', 'ctrl+alt+h')
    await expect.poll(() => snapshot(c)).toMatchObject({ playing: false, overlayVisible: false })
    const paused = (await snapshot(c)).scrollPosition
    await c.waitForTimeout(600)
    await c.evaluate(() => window.controlsApi.setOverlayVisible(true))
    await expect.poll(() => snapshot(c)).toMatchObject({ playing: false, scrollPosition: paused })
    await c.evaluate(() => window.controlsApi.setOverlayVisible(false))
    await action(c, 'Show and resume')
    await expect.poll(() => snapshot(c)).toMatchObject({ playing: true, overlayVisible: true })
    await action(c, 'Pause')
    const id = native('search', '--name', 'Teleprompt.*Controls').split('\n')[0]
    native('windowsize', id, '560', '360')
    await expect(c.getByRole('button', { name: 'Menu' })).toBeVisible()
    for (const control of [
      c.locator('#playback-position'),
      c.getByLabel('Manual speed', { exact: true }),
      c.getByRole('button', { name: /Overlay (visible|hidden)/ }),
    ]) {
      await expect(control).toBeInViewport({ ratio: 1 })
    }
    await action(c, 'Menu')
    await expect(c.getByRole('button', { name: 'Appearance' })).toBeVisible()
    await c.keyboard.press('Escape')
    await expect(c.getByRole('button', { name: 'Menu' })).toBeFocused()
  }))

test('reserved shortcuts, clicker ownership and manual overrides use the same rules', () =>
  run(async (c) => {
    const original = (await snapshot(c)).hotkeyBindings
    for (const key of ['PageDown', 'PageUp', 'Alt+Ctrl+1']) {
      const result = await c.evaluate(
        async (bindings) => {
          try {
            await window.controlsApi.updateHotkeys(bindings)
            return 'accepted'
          } catch (error) {
            return String(error)
          }
        },
        { ...original, 'play-pause': key },
      )
      expect(result).toMatch(/reserved/i)
      expect((await snapshot(c)).hotkeyBindings).toEqual(original)
    }
    await c.evaluate(() => window.controlsApi.setClickerArmed(true))
    native('key', 'Page_Down')
    await expect.poll(() => snapshot(c)).toMatchObject({ clickerMode: true, scrollPosition: 0.05, playing: false })
    native('key', 'Page_Up')
    await expect.poll(async () => (await snapshot(c)).scrollPosition).toBe(0)
    await c.evaluate(() => window.controlsApi.setClickerArmed(false))
    await c.evaluate(() => window.controlsApi.updatePreferences({ targetMode: 'duration', targetDurationSec: 2 }))
    await expect.poll(async () => (await snapshot(c)).scrollSpeed).toBeGreaterThan(400)
    const speed = (await snapshot(c)).scrollSpeed
    native('key', 'ctrl+alt+Up')
    await expect
      .poll(() => snapshot(c))
      .toMatchObject({ scrollSpeed: Math.min(speed + 10, 2000), targetMode: null })
    const manual = await c.evaluate(() => window.controlsApi.updatePreferences({ textShadow: false }))
    expect(manual.scrollSpeed).toBe(Math.min(speed + 10, 2000))
    await expect(c.getByLabel('Manual speed', { exact: true })).toHaveValue(String(Math.round(manual.scrollSpeed)))
  }))

test('mirroring preserves reading order and the eye-line follows first and last words', () =>
  run(async (c, o) => {
    for (const [eye, size] of [[0.05, 24], [0.4, 48], [0.95, 72], [0.4, 72]]) {
      for (const mirrorV of [false, true]) {
        await c.evaluate(
          ([eyeLinePosition, mirrorV, fontSize]) =>
            window.controlsApi.updatePreferences({
              eyeLinePosition,
              fontSize,
              mirrorV,
              mirrorH: mirrorV,
              focusMode: true,
            }),
          [eye, mirrorV, size] as const,
        )
        for (const edge of [0, 1]) {
          await c.evaluate((position) => window.controlsApi.seek(position), edge)
          await expect
            .poll(() =>
              o.locator('.overlay__text').evaluate((el, edge) => {
                const node = el.firstChild!
                const range = new Range()
                const index = edge ? node.textContent!.trimEnd().length - 1 : 0
                range.setStart(node, index)
                range.setEnd(node, index + 1)
                const rect = range.getBoundingClientRect()
                const line = document.querySelector('.overlay__eyeline')!.getBoundingClientRect()
                return Math.abs(rect.y + rect.height / 2 - line.y)
              }, edge),
            )
            .toBeLessThan(8)
        }
      }
    }
  }))

test('both modes honor countdown, restart, replay and controls reload', () =>
  run(async (c, o) => {
    await expect(c.locator('.digits')).toHaveText(/\d+:\d\d/)
    await c.reload()
    await expect(c.locator('.digits')).toHaveText(/\d+:\d\d/)
    for (const bannerMode of [true, false]) {
      await c.evaluate(
        (bannerMode) =>
          window.controlsApi.updatePreferences({ bannerMode, countdownEnabled: true, countdownSeconds: 2 }),
        bannerMode,
      )
      await action(c, 'Play')
      await expect(o.locator('.overlay__countdown')).toBeVisible()
      expect((await snapshot(c)).scrollPosition).toBe(0)
      await action(c, 'Pause')
      await expect(o.locator('.overlay__countdown')).toHaveCount(0)
      await action(c, 'Play')
      await expect.poll(async () => (await snapshot(c)).scrollPosition).toBeGreaterThan(0)
      await expect(o.locator('.chrono span').first()).toContainText('00:01')
      await action(c, 'Restart')
      await expect(o.locator('.chrono span').first()).toContainText('00:00')
      await c.evaluate(() => window.controlsApi.seek(1))
      await action(c, 'Replay')
      await expect.poll(() => snapshot(c)).toMatchObject({ playing: true, scrollPosition: 0 })
      await action(c, 'Restart')
    }
  }))

test('cue jumps follow measured layout, including after a change in type size', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'teleprompt-cues-'))
  // Synthetic test-only cue marker inserted in the real repository Markdown.
  const path = join(directory, 'cue.md')
  await writeFile(path, readme.replace('## Architecture', '[[CUE: Architecture]]\n\n## Architecture'))
  const second = await launch(join(directory, 'cues'), [path])
  try {
    const c = await surface(second, 'controls')
    const o = await surface(second, 'overlay')
    for (const fontSize of [24, 48]) {
      await c.evaluate((fontSize) => window.controlsApi.updatePreferences({ fontSize }), fontSize)
      await expect(o.locator('.overlay__text')).toHaveCSS('font-size', fontSize + 'px')
      await c.getByRole('button', { name: /Architecture/ }).click()
      await expect
        .poll(() =>
          o.evaluate(() =>
            Math.abs(
              document.querySelector('.overlay__eyeline')!.getBoundingClientRect().top -
                [...document.querySelectorAll('h2')]
                  .find((h) => h.textContent === 'Architecture')!
                  .getBoundingClientRect().top,
            ),
          ),
        )
        .toBeLessThan(fontSize * 1.6)
    }
  } finally {
    await stop(second)
    await rm(directory, { recursive: true, force: true })
  }
})

test('a second application holding Page Up leaves both clicker keys unarmed', () =>
  run(async (c, _o, directory) => {
    const helper = join(directory, 'shortcut-owner.cjs')
    await writeFile(
      helper,
      `
    const { app, globalShortcut } = require('electron')
    app.whenReady().then(() => {
      if (!globalShortcut.register('PageUp', () => console.log('received PageUp'))) app.exit(2)
      else console.log('holding PageUp')
    })
  `,
    )
    const owner = spawn(createRequire(import.meta.url)('electron'), [helper], {
      env: { ...process.env, XDG_CONFIG_HOME: join(directory, 'other') },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const exited = new Promise<void>((resolveExit) => owner.once('exit', () => resolveExit()))
    let output = ''
    owner.stdout.on('data', (data) => {
      output += data
    })
    owner.stderr.on('data', (data) => {
      output += data
    })
    try {
      await expect.poll(() => output).toContain('holding PageUp')
      await c.getByRole('checkbox', { name: /Arm Page/ }).click()
      await expect(c.locator('.banner-warn', { hasText: 'PageUp' })).toBeVisible()
      expect((await snapshot(c)).clickerMode).toBe(false)
      native('key', 'Page_Down', 'Page_Up')
      await expect.poll(() => output).toContain('received PageUp')
      expect((await snapshot(c)).scrollPosition).toBe(0)
    } finally {
      if (owner.exitCode === null) owner.kill('SIGTERM')
      await exited
    }
    await c.getByRole('checkbox', { name: /Arm Page/ }).click()
    await expect.poll(async () => (await snapshot(c)).clickerMode).toBe(true)
    await expect(c.locator('.banner-warn', { hasText: 'Unavailable shortcuts' })).toHaveCount(0)
  }))

test('fractional scaling preserves overlay size during repeated native drags and allows resizing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'teleprompt-drag-'))
  let app = await launch(directory, [resolve('test/fixtures/public/nasa-atom-alaska.srt')], 1.5)
  try {
    const controls = await surface(app, 'controls')
    await surface(app, 'overlay')
    await controls.evaluate(() => window.controlsApi.setOverlayVisible(true))
    // Showing an overlay that has no alpha channel builds a new window, so take the page afterwards.
    const overlay = await recoveredSurface(app, 'overlay')
    await expect(overlay.locator('.overlay__text')).toContainText('NASA')
    expect(await overlay.evaluate(() => devicePixelRatio)).toBe(1.5)
    const overlayId = () => native('search', '--onlyvisible', '--name', 'Teleprompt.*Overlay').split('\n')[0]
    let id = overlayId()
    const bounds = () => {
      const raw = native('getwindowgeometry', '--shell', id)
      const value = (name: string) => Number(raw.match(new RegExp('^' + name + '=(.*)$', 'm'))?.[1])
      return { x: value('X'), y: value('Y'), w: value('WIDTH'), h: value('HEIGHT') }
    }
    // Synthetic pointer path on an isolated X11 display. Measure the actual window in device pixels.
    const gesture = (x: number, y: number, steps: number[][]) => {
      const move = (dx: number, dy: number) =>
        ['mousemove', String(Math.round(x + dx)), String(Math.round(y + dy)), 'sleep', '0.04']
      native(...move(0, 0), 'mousedown', '1', ...steps.flatMap(([dx, dy]) => move(dx, dy)), 'mouseup', '1')
    }
    const initial = bounds()
    for (let i = 0; i < 3; i++) {
      const { x, y, w } = bounds()
      const sign = i % 2 ? -1 : 1
      gesture(x + w / 2, y + 16, [[7, 11], [-8, -5], [21, 14], [-3, -2], [14 * sign, 20 * sign]])
      await expect.poll(() => (bounds().y - y) * sign).toBeGreaterThan(12)
      expect(Math.abs(bounds().w - initial.w)).toBeLessThanOrEqual(2)
      expect(Math.abs(bounds().h - initial.h)).toBeLessThanOrEqual(2)
    }
    for (const edge of ['se', 'sw', 'ne', 'nw', 'e', 'w', 'n', 's']) {
      const { x, y, w, h } = bounds()
      const dx = edge.includes('w') ? 30 : edge.includes('e') ? -30 : 0
      const dy = edge.includes('n') ? 30 : edge.includes('s') ? -30 : 0
      gesture(
        x + (dx > 0 ? 5 : dx < 0 ? w - 5 : w / 2),
        y + (dy > 0 ? 5 : dy < 0 ? h - 5 : h / 2),
        [[dx, dy]],
      )
      await expect.poll(() => {
        const next = bounds()
        return Math.max(
          Math.abs(next.w - w + Math.abs(dx)),
          Math.abs(next.h - h + Math.abs(dy)),
          Math.abs(next.x - x - Math.max(dx, 0)),
          Math.abs(next.y - y - Math.max(dy, 0)),
        )
      }, { message: 'resize ' + edge }).toBeLessThanOrEqual(3)
    }
    // A top-left drag beyond minimum size must leave the opposite corner fixed.
    const rect = bounds()
    gesture(rect.x + 5, rect.y + 5, [[rect.w - 12, rect.h - 12]])
    await expect.poll(() => {
      const next = bounds()
      return Math.max(
        Math.abs(next.w - 300), Math.abs(next.h - 120),
        Math.abs(next.x + next.w - rect.x - rect.w),
        Math.abs(next.y + next.h - rect.y - rect.h),
      )
    }).toBeLessThanOrEqual(3)
    const saved = (await snapshot(controls)).overlayBounds
    expect(Math.abs(saved.width * 1.5 - bounds().w)).toBeLessThanOrEqual(2)
    expect(Math.abs(saved.height * 1.5 - bounds().h)).toBeLessThanOrEqual(2)
    const beforeRestart = bounds()
    await stop(app)
    app = await launch(directory, [], 1.5)
    const reopened = await surface(app, 'controls')
    expect((await snapshot(reopened)).overlayBounds).toEqual(saved)
    await reopened.evaluate(() => window.controlsApi.setOverlayVisible(true))
    await surface(app, 'overlay')
    id = overlayId()
    expect(bounds()).toEqual(beforeRestart)
  } finally {
    await stop(app)
    await rm(directory, { recursive: true, force: true })
  }
})
