import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { VideoEvent } from '@nostube/core/video-event'
import '@/i18n/config'
import { VideoTimelinePage } from './VideoTimelinePage'

// The footer's query state is under test, not thumbnail loading or scroll geometry.
vi.mock('./VideoGrid', () => ({ VideoGrid: () => <div>Existing videos</div> }))
vi.mock('@/hooks', () => ({
  useInfiniteScroll: () => ({ loadMoreRef: vi.fn(), prefetchRef: vi.fn() }),
}))

afterEach(cleanup)

const videos = [{ id: 'existing' }] as VideoEvent[]

it('keeps the loading indicator until the relay query finishes, even after results are visible', () => {
  const props = { videos, loading: false, exhausted: false, onLoadMore: vi.fn() }
  const { rerender } = render(<VideoTimelinePage {...props} subscriptionActive />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading more...')
  expect(screen.getByText('Existing videos')).toBeInTheDocument()

  rerender(<VideoTimelinePage {...props} subscriptionActive={false} />)
  expect(screen.queryByRole('status')).toBeNull()
})

it('also shows background prefetching without claiming that the list is finished', () => {
  render(
    <VideoTimelinePage videos={videos} loading={false} exhausted prefetching onLoadMore={vi.fn()} />
  )
  expect(screen.getByRole('status')).toHaveTextContent('Loading more...')
  expect(screen.queryByText('No more videos to load.')).toBeNull()
})
