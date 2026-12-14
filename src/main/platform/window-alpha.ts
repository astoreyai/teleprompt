import { execFile } from 'node:child_process'
import { findTrustedExecutable } from '../presentation.js'

export function parseXwininfoDepth(output: string): number | null {
  const match = /^\s*Depth:\s*(\d+)\s*$/m.exec(output)
  return match ? Number(match[1]) : null
}

/**
 * Whether an X11 window was created with an alpha channel. X11 fixes this at
 * creation: a window made while no compositor is running stays opaque.
 * Resolves null when it cannot be determined (Wayland, or no xwininfo).
 */
export function x11WindowHasAlpha(handle: Buffer): Promise<boolean | null> {
  // Bare X sessions and CI set DISPLAY without XDG_SESSION_TYPE; only Wayland is excluded.
  if (process.platform !== 'linux' || !process.env.DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland') {
    return Promise.resolve(null)
  }
  const xwininfo = findTrustedExecutable('xwininfo')
  if (!xwininfo) return Promise.resolve(null)
  return new Promise((resolveAlpha) => {
    execFile(xwininfo, ['-id', String(handle.readUInt32LE(0))], { timeout: 2000 }, (error, stdout) => {
      const depth = error ? null : parseXwininfoDepth(stdout)
      resolveAlpha(depth === null ? null : depth === 32)
    })
  })
}
