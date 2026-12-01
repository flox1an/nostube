import { describe, expect, it } from 'vitest'
import {
  getExplicitContentWarning,
  hasNsfwHashtag,
  hasNsfwPlatformAttributes,
} from './nsfw-platform-detection'

describe('NSFW platform detection', () => {
  it('detects the supplied xHamster import attributes', () => {
    expect(
      hasNsfwPlatformAttributes([
        ['d', 'xhamster-xhvyK3N'],
        ['source', 'xhamster'],
      ])
    ).toBe(true)
  })

  it('matches d prefixes and exact source values case-insensitively', () => {
    expect(hasNsfwPlatformAttributes([['d', '  XHAMSTER-video']])).toBe(true)
    expect(hasNsfwPlatformAttributes([['source', ' XhAmStEr ']])).toBe(true)
  })

  it('detects PornTubeAI d prefixes and client values case-insensitively', () => {
    expect(hasNsfwPlatformAttributes([['d', '  PORNTUBEAI-video']])).toBe(true)
    expect(hasNsfwPlatformAttributes([['client', ' PornTubeAI ']])).toBe(true)
  })

  it('detects PMVHaven d prefixes and client values case-insensitively', () => {
    expect(hasNsfwPlatformAttributes([['d', '  PMVHAVEN-6a44843ecd1d5ca72c761a89']])).toBe(true)
    expect(hasNsfwPlatformAttributes([['client', ' PMVHaven ']])).toBe(true)
  })

  it('detects a matching value in any repeated d or source tag', () => {
    expect(
      hasNsfwPlatformAttributes([
        ['source', 'youtube'],
        ['source', 'xhamster'],
      ])
    ).toBe(true)
  })

  it('does not match unrelated attributes or source prefixes', () => {
    expect(hasNsfwPlatformAttributes([['d', 'youtube-video']])).toBe(false)
    expect(hasNsfwPlatformAttributes([['source', 'xhamster-mirror']])).toBe(false)
  })

  it('flags adult hashtags but not words that merely contain them', () => {
    expect(hasNsfwPlatformAttributes([['t', ' NSFW ']])).toBe(true)
    expect(hasNsfwHashtag(['storytime', 'Porn'])).toBe(true)
    expect(hasNsfwHashtag(['ainsfw', 'pornography-awareness'])).toBe(false)
  })

  it('preserves explicit warnings and ignores whitespace-only warnings', () => {
    expect(getExplicitContentWarning([['content-warning', 'Graphic violence']])).toBe(
      'Graphic violence'
    )
    expect(getExplicitContentWarning([['content-warning', '  ']])).toBeUndefined()
  })
})
