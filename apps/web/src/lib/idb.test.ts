import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDatabaseOpener } from './idb'

afterEach(() => vi.unstubAllGlobals())

describe('createDatabaseOpener', () => {
  it('caches successful opens, runs upgrades, and retries request errors', async () => {
    const requests: IDBOpenDBRequest[] = []
    const open = vi.fn(() => {
      const request = {} as IDBOpenDBRequest
      requests.push(request)
      return request
    })
    vi.stubGlobal('indexedDB', { open })
    const upgrade = vi.fn()
    const openDB = createDatabaseOpener('test', 1, upgrade)
    const first = openDB()
    expect(openDB()).toBe(first)
    const error = new Error('open failed')
    Object.assign(requests[0], { error })
    requests[0].onerror?.(new Event('error'))
    await expect(first).rejects.toBe(error)

    const second = openDB()
    const db = {} as IDBDatabase
    Object.assign(requests[1], { result: db })
    requests[1].onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)
    requests[1].onsuccess?.(new Event('success'))
    await expect(second).resolves.toBe(db)
    expect(upgrade).toHaveBeenCalledWith(db)
    expect(openDB()).toBe(second)
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('preserves guard and synchronous open failure behavior', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const guarded = createDatabaseOpener('test', 1, () => {}, { guard: true })
    const first = guarded()
    await expect(first).rejects.toThrow('IndexedDB is not available in this environment')
    expect(guarded()).toBe(first)

    const error = new Error('synchronous failure')
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw error
      },
    })
    const synchronous = createDatabaseOpener('test', 1, () => {}, { synchronousOpen: true })
    expect(synchronous).toThrow(error)
    expect(synchronous()).toBeInstanceOf(Promise)
  })
})
