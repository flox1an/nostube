import { useEffect } from 'react'
import { appTitle, pageTitle } from '@nostube/core/instance-config'

/** Sets `document.title` to "<page> - <app>" (just the app title when `page` is empty) and restores it on unmount. */
export function usePageTitle(page?: string | null) {
  useEffect(() => {
    document.title = pageTitle(page)
    return () => {
      document.title = appTitle()
    }
  }, [page])
}
