import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { download, type DriveFile } from './drive'
import { DrivePage } from './DrivePage'
import { addDoc, docFor, getDoc, getFile, listDocs, removeDoc, saveDoc, sizeText, title, type Doc } from './library'
import { Reader } from './Reader'
import { Cover, DeleteButton, Emoji, emojiOf, Icon, Sheet } from './ui'

/** '' is the start page, 'drive' the newest files, 'drive/<id>' a folder. */
const readRoute = () => (/^#drive(\/[\w-]+)?$/.test(location.hash) ? location.hash.slice(1) : '')
const DRIVE = 'drive-view'
const isReading = () => location.hash === '#read'

export function App() {
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [route, setRoute] = useState(readRoute)
  const tab = route ? 'drive' : 'home'
  const [reading, setReading] = useState<{ doc: Doc; file: Blob } | null>(null)
  const [getting, setGetting] = useState<{ name: string; share: number; stop: () => void } | null>(null)
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)

  const refresh = useCallback(() => listDocs().then(setDocs, () => {
    setDocs([])
    setError('เก็บไฟล์ในเครื่องนี้ไม่ได้ ถ้าเปิดแบบไม่ระบุตัวตนอยู่ ให้เปิดในหน้าต่างปกติ')
  }), [])
  useEffect(() => {
    // The page being read lives only in memory, so a reload starts from the list.
    if (isReading()) history.replaceState(null, '', '#home')
    refresh()
    const read = () => { if (!isReading()) { setReading(null); setRoute(readRoute()); refresh() } }
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [refresh])

  // The Drive button opens the way of looking that was used last.
  if (route) localStorage.setItem(DRIVE, route === 'drive' ? 'drive' : 'drive/root')
  const start = (doc: Doc, file: Blob) => { setError(''); setReading({ doc, file }); location.hash = 'read' }

  const openDoc = async (d: Doc) => {
    // The list on the screen can be older than what the reader saved last.
    const [file, saved] = await Promise.all([getFile(d.id), getDoc(d.id)]).catch(() => [undefined, undefined])
    if (!file) return setError('ไม่พบไฟล์นี้ในเครื่องแล้ว เปิดจาก Drive หรือเลือกไฟล์ใหม่')
    const doc = { ...(saved ?? d), openedAt: Date.now() }
    saveDoc(doc).catch(() => {})
    start(doc, file)
  }

  const store = async (id: string, name: string, file: Blob, modified?: string) => {
    let doc: Doc = { id, name, size: file.size, modified, openedAt: Date.now(), page: 1, at: 0, pages: 0 }
    // Reading still works when the device is full; only the copy for later is missing.
    try { doc = await docFor(id, name, file.size, modified); await addDoc(doc, file) } catch { /* opened without a copy */ }
    start(doc, file)
  }

  const openLocal = async (file: File | undefined) => {
    if (!file) return
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return setError('เปิดได้เฉพาะไฟล์ PDF')
    await store(`local-${file.name}-${file.size}`, file.name, file)
  }

  const openDrive = async (f: DriveFile) => {
    const saved = await getDoc(f.id).catch(() => undefined)
    if (saved && saved.modified === f.modifiedTime) return openDoc(saved)
    const stop = new AbortController()
    setError('')
    setGetting({ name: f.name, share: 0, stop: () => stop.abort() })
    try {
      const file = await download(f, (share) => setGetting((g) => g && { ...g, share }), stop.signal)
      if (!stop.signal.aborted) await store(f.id, f.name, file, f.modifiedTime)
    } catch (e) {
      if (!stop.signal.aborted) setError((e as Error).message)
    }
    setGetting(null)
  }

  if (reading) return <Reader key={reading.doc.id} doc={reading.doc} file={reading.file} onBack={() => history.back()} />

  const drop = (e: DragEvent) => { e.preventDefault(); openLocal(e.dataTransfer.files[0]) }
  return (
    <div className="app" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <nav aria-label="เมนูหลัก">
        <strong>อ่าน</strong>
        <a href="#home" aria-current={tab === 'home' ? 'page' : undefined}><Icon d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z" /><span>ล่าสุด</span></a>
        <button type="button" className="add" onClick={() => picker.current?.click()}><Icon d="M12 5v14M5 12h14" /><span>เปิดไฟล์ในเครื่อง</span></button>
        <a href={`#${localStorage.getItem(DRIVE) ?? 'drive'}`} aria-current={tab === 'drive' ? 'page' : undefined}><Icon d="M9 4h6l6 11-3 5H6l-3-5zM9 4l6 11M15 4 6 20M3 15h18" /><span>Drive</span></a>
      </nav>
      <input ref={picker} type="file" accept="application/pdf,.pdf" hidden aria-label="เลือกไฟล์ PDF"
        onChange={(e) => { openLocal(e.target.files?.[0]); e.target.value = '' }} />
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        {tab === 'home' && docs && <Home docs={docs} open={openDoc} pick={() => picker.current?.click()} refresh={refresh} />}
        {tab === 'drive' && <DrivePage key={route} where={route.split('/')[1] ?? null} open={openDrive} />}
      </main>
      {getting && (
        <Sheet title="กำลังโหลดจาก Drive" onClose={getting.stop}>
          <p className="name">{title(getting.name)}</p>
          <i className="level tall"><i style={{ width: `${getting.share * 100}%` }} /></i>
          <p className="note" role="status">{Math.round(getting.share * 100)}%</p>
        </Sheet>
      )}
    </div>
  )
}

const done = (d: Doc) => (d.pages ? (d.pages === 1 ? 1 : (d.page - 1) / (d.pages - 1)) : 0)

function Home({ docs, open, pick, refresh }: { docs: Doc[]; open: (d: Doc) => void; pick: () => void; refresh: () => void }) {
  const [menu, setMenu] = useState<Doc | null>(null)
  const last = docs[0]
  if (!last) {
    return (
      <section className="first">
        <Cover />
        <h1>อ่าน</h1>
        <p>เปิด PDF แล้วกลับมาอ่านต่อหน้าเดิมได้เสมอ</p>
        <button type="button" className="main" onClick={pick}>เปิดไฟล์ในเครื่อง</button>
        <a className="pill" href="#drive">เลือกจาก Google Drive</a>
      </section>
    )
  }
  return (
    <>
      <section className="hero">
        <h1>อ่านค้างไว้</h1>
        <p className="big"><span>หน้า</span> {last.page}</p>
        <p className="name">{title(last.name)}</p>
        <button type="button" className="main" onClick={() => open(last)}>อ่านต่อ</button>
      </section>
      <section>
        <h3 className="head">ไฟล์ในเครื่องนี้<span>{sizeText(docs.reduce((n, d) => n + d.size, 0))}</span></h3>
        <ul className="rows">
          {docs.map((d) => (
            <li key={d.id}>
              <button type="button" className="row" onClick={() => open(d)}>
                <Emoji>{emojiOf(d.name)}</Emoji>
                <span>
                  <b>{title(d.name)}</b><small>หน้า {d.page}{d.pages > 0 && ` จาก ${d.pages}`}{!!d.lights?.length && ` · ไฮไลต์ ${d.lights.length}`}</small>
                  <i className="level" aria-hidden="true"><i style={{ width: `${done(d) * 100}%` }} /></i>
                </span>
              </button>
              <button type="button" className="more" aria-label={`ตัวเลือกของ ${title(d.name)}`} onClick={() => setMenu(d)}><Icon d="M5 12h.01M12 12h.01M19 12h.01" /></button>
            </li>
          ))}
        </ul>
      </section>
      {menu && (
        <Sheet title="ไฟล์นี้" onClose={() => setMenu(null)}>
          <p className="name">{title(menu.name)}</p>
          <p className="note">{sizeText(menu.size)} เก็บไว้อ่านโดยไม่ต้องต่ออินเทอร์เน็ต ลบแล้วหน้าที่ค้างไว้และไฮไลต์จะหายด้วย แต่ไฟล์ต้นฉบับยังอยู่</p>
          <div className="actions"><DeleteButton label="ลบออกจากแอป" onDelete={async () => { await removeDoc(menu.id); setMenu(null); refresh() }} /></div>
        </Sheet>
      )}
    </>
  )
}
