import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isAllowedEventMediaUrl } from '@nostube/core/media-url-policy'
import { RichTextContent } from '@/components/RichTextContent'
import type { ChatAppearance } from './chat-appearance'

const IMAGE_PATH = /\.(?:jpe?g|png|gif|webp|apng)$/i

function imageLinks(content: string): string[] {
  const links: string[] = []
  for (const word of content.split(/\s+/)) {
    const link = word.replace(/[.,!?;:)\]"']+$/, '')
    try {
      const url = new URL(link)
      if (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        IMAGE_PATH.test(url.pathname) &&
        isAllowedEventMediaUrl(link) &&
        !links.includes(link)
      ) {
        links.push(link)
        if (links.length === 3) break
      }
    } catch {
      // Text that is not a URL stays in the message.
    }
  }
  return links
}

function ChatImage({ url, automatic }: { url: string; automatic: boolean }) {
  const { t } = useTranslation()
  const [revealed, setRevealed] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!automatic && !revealed) {
    return (
      <button
        type="button"
        className="rounded-md bg-muted px-2 py-1 text-xs text-accent-foreground hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => setRevealed(true)}
      >
        {t('liveChat.showImage', {
          defaultValue: 'Show image from {{host}}',
          host: new URL(url).host,
        })}
      </button>
    )
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="block w-fit max-w-full">
      {failed ? (
        <span className="text-xs text-accent-foreground underline">{url}</span>
      ) : (
        <img
          src={url}
          alt={t('liveChat.imageAlt', 'Image shared in chat')}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="max-h-[140px] max-w-full rounded-md object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </a>
  )
}

export function ChatContent({
  content,
  author,
  host,
  viewer,
  followed,
  score,
  images,
  emojiTags,
}: {
  content: string
  author?: string
  host: string
  viewer?: string
  followed: ReadonlySet<string>
  score?: number | null
  images: ChatAppearance['images']
  emojiTags?: string[][]
}) {
  const links = images === 'off' ? [] : imageLinks(content)
  const automatic =
    images === 'all' ||
    (!!author &&
      (author === viewer ||
        author === host ||
        followed.has(author) ||
        (score != null && score >= 0.4)))
  const text = links.reduce((remaining, link) => remaining.split(link).join(''), content).trim()
  return (
    <>
      <RichTextContent
        content={links.length ? text : content}
        authorPubkey={author}
        emojiTags={emojiTags}
        inline
      />
      {links.length > 0 && (
        <div className="mt-1 flex flex-col items-start gap-1">
          {links.map(link => (
            <ChatImage key={link} url={link} automatic={automatic} />
          ))}
        </div>
      )}
    </>
  )
}
