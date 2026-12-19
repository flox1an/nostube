import { useTranslation } from 'react-i18next'
import type { PublicationTarget } from '@nostube/widgets/publication'
import { hostOf } from '@/lib/blossom-servers'

interface StorageSummaryProps {
  servers: string[]
  targets?: PublicationTarget[]
  stored?: boolean
  mirroring?: boolean
  multipleFiles?: boolean
}

export function StorageSummary({
  servers,
  targets = [],
  stored,
  mirroring,
  multipleFiles,
}: StorageSummaryProps) {
  const { t } = useTranslation()
  // Hosts in the upload plan may be skipped or replaced. Only returned blob
  // descriptors establish where the finished video is actually stored.
  const states = new Map(targets.map(target => [hostOf(target.url), target.status]))
  const hosts = [...new Set([...states.keys(), ...servers.map(hostOf)])]
  const current =
    hosts.find(host => states.get(host) === 'pending') ??
    hosts.find(host => states.get(host) === 'confirmed') ??
    hosts[0]
  if (!current) return null

  const location = stored
    ? t('upload.rail.stored', { defaultValue: 'Stored on {{hosts}}', hosts: current })
    : states.size
      ? 'Blossom · ' + current
      : t('upload.rail.planned', { defaultValue: 'Planned storage' }) + ' · ' + current
  if (hosts.length === 1) return <p className="text-sm wrap-anywhere">{location}</p>

  const count = hosts.length - 1
  const outstanding = targets.filter(target => target.status === 'pending').length
  const extra =
    mirroring && outstanding
      ? t('upload.rail.copiesPending', {
          count: outstanding,
          defaultValue: outstanding === 1 ? '1 copy pending' : '{{count}} copies pending',
        })
      : stored && !multipleFiles
        ? t('upload.rail.copies', {
            count,
            defaultValue: count === 1 ? '1 copy' : '{{count}} copies',
          })
        : t('upload.rail.moreServers', {
            count,
            defaultValue: count === 1 ? '1 more server' : '{{count}} more servers',
          })
  return (
    <details className="text-sm">
      <summary className="cursor-pointer wrap-anywhere">
        {location}{' '}
        <span className="whitespace-nowrap text-muted-foreground">
          {mirroring && outstanding ? '·' : '+'} {extra}
        </span>
      </summary>
      <ul className="mt-2 space-y-1">
        {hosts.map(host => {
          const state = stored ? 'confirmed' : states.get(host)
          return (
            <li key={host} className="flex flex-wrap justify-between gap-x-3">
              <span className="min-w-0 wrap-anywhere">{host}</span>
              <span
                className={
                  state === 'failed' || state === 'timeout'
                    ? 'text-destructive'
                    : 'text-muted-foreground'
                }
              >
                {state
                  ? t('publication.target.' + state, { defaultValue: state })
                  : t('upload.rail.plannedHost', { defaultValue: 'Planned' })}
              </span>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
