import { describe, expect, it } from 'vitest'
import { parseXwininfoDepth } from './window-alpha.js'

// `opaque` is a verbatim `xwininfo -id` excerpt from a Teleprompt 1.1.1 overlay on KDE X11.
// `alpha` is synthetic: the same excerpt with the depth a compositor-backed window reports.
const opaque = `
xwininfo: Window id: 0xac0000c "Teleprompt — Overlay"

  Absolute upper-left X:  331
  Absolute upper-left Y:  175
  Width: 1496
  Height: 687
  Depth: 24
  Visual: 0x21
  Visual Class: TrueColor
`
const alpha = opaque.replace('Depth: 24', 'Depth: 32')

describe('parseXwininfoDepth', () => {
  it('reads the depth that decides whether the overlay can be see-through', () => {
    expect(parseXwininfoDepth(opaque)).toBe(24)
    expect(parseXwininfoDepth(alpha)).toBe(32)
  })

  it('reports unknown rather than guessing when the tool prints no depth', () => {
    expect(parseXwininfoDepth('xwininfo: error: No such window with id 0x1')).toBeNull()
  })
})
