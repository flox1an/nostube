import { afterEach, describe, expect, it, vi } from 'vitest'

import { guardedAuth } from './nostr-connect-client'

afterEach(() => vi.restoreAllMocks())

describe('guardedAuth', () => {
  it.each(['javascript:alert(document.cookie)', 'data:text/html,<script>1</script>', 'not a url'])(
    'refuses the signer address %s',
    async url => {
      const open = vi.fn()
      await expect(guardedAuth(open)(url)).rejects.toThrow('unsafe')
      expect(open).not.toHaveBeenCalled()
    }
  )

  it('opens an https address, in a popup without opener by default', async () => {
    const popup = vi.spyOn(window, 'open').mockReturnValue(null)
    await guardedAuth()('https://signer.example/approve?id=1')
    expect(popup).toHaveBeenCalledWith(
      'https://signer.example/approve?id=1',
      'auth',
      expect.stringContaining('noopener')
    )
  })
})
