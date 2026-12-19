import { describe, expect, it } from 'vitest'
import { buildCommentReplyTags, buildTopLevelCommentTags } from './comments'

const relay = 'wss://relay.example'
const parent = { id: 'comment', pubkey: 'commenter' }

describe.each([21, 22, 34235, 34236])('NIP-22 comments on kind %i', videoKind => {
  const target = { videoId: 'video', authorPubkey: 'creator', videoKind, identifier: 'clip' }
  const address = videoKind >= 30000 ? [`${videoKind}:creator:clip`] : []
  const values = (tags: string[][], name: string) => tags.filter(t => t[0] === name).map(t => t[1])

  it('references the video as root and parent', () => {
    const tags = buildTopLevelCommentTags(target, relay)
    expect(tags.filter(t => t[0] === 'E')).toEqual([['E', 'video', relay, 'creator']])
    expect(values(tags, 'A')).toEqual(address)
    expect(values(tags, 'a')).toEqual(address)
    expect(values(tags, 'e')).toEqual(['video'])
  })

  it('keeps the video root and references only the parent comment in e', () => {
    const tags = buildCommentReplyTags(target, parent, relay)
    expect(tags.filter(t => t[0] === 'E')).toEqual([['E', 'video', relay, 'creator']])
    expect(values(tags, 'A')).toEqual(address)
    expect(values(tags, 'e')).toEqual([parent.id])
    expect(values(tags, 'a')).toEqual([])
  })
})
