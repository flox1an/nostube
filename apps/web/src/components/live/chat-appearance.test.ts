import { describe, expect, it } from 'vitest'
import { MOBILE_CHAT_APPEARANCE, normalizeChatAppearance } from './chat-appearance'

describe('normalizeChatAppearance', () => {
  it('fills unset fields from the device defaults and keeps the viewer’s choices', () => {
    expect(normalizeChatAppearance({}, MOBILE_CHAT_APPEARANCE)).toEqual(MOBILE_CHAT_APPEARANCE)
    const chosen = normalizeChatAppearance(
      { fontSize: 12, showTrust: true },
      MOBILE_CHAT_APPEARANCE
    )
    expect(chosen).toMatchObject({ fontSize: 12, showTrust: true, hideMuted: true })
  })

  it('defaults images to trusted and rejects invalid values', () => {
    expect(normalizeChatAppearance({}).images).toBe('trusted')
    expect(normalizeChatAppearance({ images: 'all' }).images).toBe('all')
    expect(normalizeChatAppearance({ images: 'off' }).images).toBe('off')
    expect(normalizeChatAppearance({ images: 'everywhere' }).images).toBe('trusted')
    expect(normalizeChatAppearance({ images: 1 }).images).toBe('trusted')
  })
})
