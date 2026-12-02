import type { IAccount } from 'applesauce-accounts'
import type { NostrEvent } from 'nostr-tools'
import { PublishRelaysError } from '@nostube/widgets/publish-relays'

export async function signDraft(
  signer: IAccount['signer'],
  draft: { kind: number; content: string; tags: string[][] }
): Promise<NostrEvent> {
  return (await signer.signEvent({
    ...draft,
    tags: [...draft.tags, ['client', 'nostube']],
    created_at: Math.floor(Date.now() / 1000),
  })) as unknown as NostrEvent
}

export function relayRefusals(err: unknown, refused: string, noRelays: string): never {
  if (!(err instanceof PublishRelaysError)) throw err
  throw new Error(
    err.responses.length
      ? err.responses.map(r => `${r.from}: ${r.message || refused}`).join('; ')
      : noRelays
  )
}
