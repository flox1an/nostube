import { afterEach, describe, expect, it } from 'vitest'

import { parseURLParams } from './url-params'

const accent = (query: string) => {
  window.history.replaceState(null, '', `/embed.html${query}`)
  return parseURLParams().accentColor
}

afterEach(() => window.history.replaceState(null, '', '/'))

describe('embed accent colour', () => {
  it('takes six hex digits', () => {
    expect(accent('?color=e11d48')).toBe('e11d48')
    expect(accent('?color=E11D48')).toBe('E11D48')
  })

  it.each([
    '',
    '?color=',
    '?color=red',
    '?color=%23e11d48',
    '?color=e11d48;background:url(//evil.example)',
    '?color=e11d4',
    '?color=e11d488',
  ])('falls back to the default for %s', query => {
    expect(accent(query)).toBe('8b5cf6')
  })
})
