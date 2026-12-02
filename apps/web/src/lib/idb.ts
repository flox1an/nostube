export function createDatabaseOpener(
  name: string,
  version: number,
  upgrade: (db: IDBDatabase) => void,
  options?: { guard?: boolean; synchronousOpen?: boolean; openError?: string }
): () => Promise<IDBDatabase> {
  let dbPromise: Promise<IDBDatabase> | null = null

  return () => {
    if (dbPromise) return dbPromise

    const open = (resolve: (db: IDBDatabase) => void, reject: (error: unknown) => void) => {
      if (options?.guard && typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is not available in this environment'))
        return
      }
      const request = indexedDB.open(name, version)
      request.onupgradeneeded = () => upgrade(request.result)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => {
        dbPromise = null
        reject(options?.openError ? (request.error ?? new Error(options.openError)) : request.error)
      }
    }

    if (options?.synchronousOpen) {
      const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>()
      dbPromise = promise
      open(resolve, reject)
      return promise
    }

    dbPromise = new Promise<IDBDatabase>(open)
    return dbPromise
  }
}

export function withTransaction<T>(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => T
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode)
    const result = action(tx.objectStore(storeName))
    tx.oncomplete = () => resolve(result)
    tx.onerror = () => reject(tx.error)
  })
}

export function idbTx(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode
): { store: IDBObjectStore; done: Promise<void> } {
  const { promise: done, resolve, reject } = Promise.withResolvers<void>()
  const tx = db.transaction(storeName, mode)
  tx.oncomplete = () => resolve()
  tx.onerror = () => reject(tx.error ?? new Error('IDB transaction error'))
  tx.onabort = () => reject(tx.error ?? new Error('IDB transaction aborted'))
  return { store: tx.objectStore(storeName), done }
}
