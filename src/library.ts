import type { Highlight } from './highlight'

/** What is kept on this device: the PDF files, where reading stopped in each, and the highlights. */
export interface Doc {
  id: string
  name: string
  size: number
  openedAt: number
  page: number
  /** How far down that page, 0 to 1. */
  at: number
  pages: number
  lights?: Highlight[]
  /** Drive's own time stamp, to notice a newer copy there. */
  modified?: string
}

let opening: Promise<IDBDatabase> | undefined
const open = () => (opening ??= new Promise((ok, fail) => {
  const r = indexedDB.open('pdf-reader', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('files') }
  r.onsuccess = () => ok(r.result)
  r.onerror = () => { opening = undefined; fail(r.error) }
}))

async function run<T>(mode: IDBTransactionMode, work: (docs: IDBObjectStore, files: IDBObjectStore) => IDBRequest<T> | void) {
  const db = await open()
  return new Promise<T>((ok, fail) => {
    const tx = db.transaction(['docs', 'files'], mode)
    const r = work(tx.objectStore('docs'), tx.objectStore('files'))
    tx.oncomplete = () => ok(r?.result as T)
    tx.onerror = tx.onabort = () => fail(tx.error)
  })
}

export const listDocs = async () => (await run<Doc[]>('readonly', (d) => d.getAll())).sort((a, b) => b.openedAt - a.openedAt)
export const getDoc = (id: string) => run<Doc | undefined>('readonly', (d) => d.get(id))
export const getFile = (id: string) => run<Blob | undefined>('readonly', (_, f) => f.get(id))
export const saveDoc = (doc: Doc) => run('readwrite', (d) => { d.put(doc) })
export const removeDoc = (id: string) => run('readwrite', (d, f) => { d.delete(id); f.delete(id) })
export async function addDoc(doc: Doc, file: Blob) {
  await run('readwrite', (d, f) => { d.put(doc); f.put(file, doc.id) })
  navigator.storage?.persist?.().catch(() => {})
}

/** Keeps the reading position when the same file is opened again. */
export async function docFor(id: string, name: string, size: number, modified?: string): Promise<Doc> {
  const old = await getDoc(id)
  return { page: 1, at: 0, pages: 0, ...old, id, name, size, modified, openedAt: Date.now() }
}

export const sizeText = (bytes: number) =>
  bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`
export const title = (name: string) => name.replace(/\.pdf$/i, '')
