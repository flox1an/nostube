import { describe, expect, it } from 'vitest'
import { updateVariantProgress, transcodeFraction } from './transcode-progress'

const rows = ['720p', '480p'].map(label => ({ label, status: 'pending' as const, progress: 0 }))

describe('conversion progress', () => {
  it('shows only the current MP4 as active and weights each resolution once', () => {
    const first = updateVariantProgress(rows, 0, 0.6, false)
    expect(first.map(row => row.status)).toEqual(['active', 'pending'])
    expect(transcodeFraction(first)).toBeCloseTo(0.3)
    const second = updateVariantProgress(first, 1, 0.4, false)
    expect(second.map(row => row.status)).toEqual(['done', 'active'])
    expect(transcodeFraction(second)).toBeCloseTo(0.7)
  })

  it('keeps failures visible when the next MP4 finishes', () => {
    const result = updateVariantProgress([{ ...rows[0], status: 'error' }, rows[1]], 1, 1, false)
    expect(result.map(row => row.status)).toEqual(['error', 'done'])
  })

  it('counts shared HLS progress only once', () => {
    const result = updateVariantProgress(rows, 0, 0.35, true)
    expect(result.map(row => row.progress)).toEqual([0.35, 0.35])
    expect(transcodeFraction(result)).toBeCloseTo(0.35)
  })
})
