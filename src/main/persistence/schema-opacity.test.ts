import { describe, expect, it } from 'vitest'
import { MIN_OPACITY } from '../../shared/contracts.js'
import { createDefaultSnapshot } from '../../shared/defaults.js'
import { parsePersistedState, persistedFromSnapshot } from './schema.js'

// Synthetic settings: the state this version writes, carrying the 0.05 opacity seen in a real
// 1.1.1 profile where the slider had no effect on Linux. Kept apart from schema.test.ts, which
// holds only captured application output.
describe('persisted overlay opacity below the readable floor (synthetic settings)', () => {
  const saved = persistedFromSnapshot(createDefaultSnapshot())

  it('resets an unreadably faint value and says so', () => {
    const faint = parsePersistedState({ ...saved, state: { ...saved.state, opacity: 0.05 } })
    expect(faint.value.state.opacity).toBe(createDefaultSnapshot().opacity)
    expect(faint.issues).toEqual(['overlay opacity was reset to 85% because the saved value is too faint to read'])
  })

  it('keeps a value at the floor without a notice', () => {
    const readable = parsePersistedState({ ...saved, state: { ...saved.state, opacity: MIN_OPACITY } })
    expect(readable.value.state.opacity).toBe(MIN_OPACITY)
    expect(readable.issues).toEqual([])
  })
})
