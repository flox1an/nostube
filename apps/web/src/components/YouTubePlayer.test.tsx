import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { YouTubePlayer } from './YouTubePlayer'

describe('YouTubePlayer', () => {
  it('embeds a real video id from youtube-nocookie', () => {
    const { container } = render(<YouTubePlayer videoId="dQw4w9WgXcQ" />)
    expect(container.querySelector('iframe')?.getAttribute('src')).toMatch(
      /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/
    )
  })

  it.each(['../../watch', 'dQw4w9WgXc?', 'dQw4w9WgXcQ/x', '', 'a'.repeat(40)])(
    'renders no frame for the event-supplied id %j',
    videoId => {
      const { container } = render(<YouTubePlayer videoId={videoId} />)
      expect(container.querySelector('iframe')).toBeNull()
    }
  )
})
