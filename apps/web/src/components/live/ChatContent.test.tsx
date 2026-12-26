import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChatContent } from './ChatContent'

vi.mock('@/components/RichTextContent', () => ({
  RichTextContent: ({ content }: { content: string }) => <span>{content}</span>,
}))

const base = {
  content: 'Look https://media.example/hello.GIF?size=2!',
  author: 'stranger',
  host: 'host',
  viewer: 'me',
  followed: new Set(['friend']),
  images: 'trusted' as const,
}

describe('chat images', () => {
  it('does not request untrusted images until clicked', () => {
    render(<ChatContent {...base} />)
    expect(screen.queryByRole('img')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /show image from media.example/i }))
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://media.example/hello.GIF?size=2')
    expect(screen.getByText('Look !')).toBeInTheDocument()
  })

  it.each([
    { author: 'me' },
    { author: 'host' },
    { author: 'friend' },
    { score: 0.4 },
    { images: 'all' as const },
  ])('automatically shows allowed images for %o', overrides => {
    render(<ChatContent {...base} {...overrides} />)
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://media.example/hello.GIF?size=2')
  })

  it.each([{ score: 0.39 }, { score: null }, { author: undefined }])(
    'keeps untrusted or unknown authors behind a button for %o',
    overrides => {
      render(<ChatContent {...base} {...overrides} />)
      expect(screen.queryByRole('img')).toBeNull()
      expect(screen.getByRole('button', { name: /show image/i })).toBeInTheDocument()
    }
  )

  it('leaves URLs as text when images are off', () => {
    render(<ChatContent {...base} images="off" />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText(base.content)).toBeInTheDocument()
  })

  it('limits previews to three distinct safe image URLs, leaving other links in the message', () => {
    render(
      <ChatContent
        {...base}
        images="all"
        content="https://cdn.example/1.jpg https://cdn.example/2.png https://cdn.example/3.apng https://cdn.example/4.webp http://127.0.0.1/x.png https://cdn.example/page"
      />
    )
    expect(screen.getAllByRole('img')).toHaveLength(3)
    expect(screen.getByText(/4.webp.*127.0.0.1\/x.png.*cdn.example\/page/)).toBeInTheDocument()
  })

  it('keeps a failed image accessible as a link', () => {
    render(<ChatContent {...base} images="all" />)
    fireEvent.error(screen.getByRole('img'))
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://media.example/hello.GIF?size=2'
    )
  })
})
