import { useEffect, useRef, useState, type FormEvent } from 'react'
import { saveDoc, title, type Doc } from './library'
import type { Hit } from './search'
import { Icon, Sheet } from './ui'
import { MAX_ZOOM, openPdf, Viewer } from './viewer'

const NIGHT = 'night'

export function Reader({ doc, file, onBack }: { doc: Doc; file: Blob; onBack: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer | null>(null)
  const [page, setPage] = useState(doc.page)
  const [pages, setPages] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [bars, setBars] = useState(true)
  const [night, setNight] = useState(() => localStorage.getItem(NIGHT) === '1')
  const [jump, setJump] = useState(false)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const [lock, setLock] = useState<{ give: (p: string) => void; again: boolean } | null>(null)

  useEffect(() => {
    let live = true
    let task: ReturnType<typeof openPdf> | undefined
    let timer = 0
    const place = { ...doc }
    const save = () => { clearTimeout(timer); timer = 0; if (place.pages) saveDoc(place).catch(() => {}) }
    const hide = () => { if (document.visibilityState === 'hidden') save() }
    document.addEventListener('visibilitychange', hide)
    ;(async () => {
      const data = await file.arrayBuffer()
      if (!live) return
      task = openPdf(data, (give, again) => setLock({ give, again }))
      const pdf = await task.promise
      if (!live || !box.current) return
      setLock(null)
      const v = await Viewer.create(box.current, pdf, {
        zoom: setZoom,
        tap: () => setBars((b) => !b),
        place: (n, at) => {
          if (!live) return
          setPage(n)
          place.page = n
          place.at = at
          if (!timer) timer = window.setTimeout(save, 500)
        },
      })
      if (!live) return v.destroy()
      viewer.current = v
      place.pages = pdf.numPages
      setPages(pdf.numPages)
      v.goTo(doc.page, doc.at)
    })().catch((e: Error) => {
      if (!live) return
      if (e.name === 'InvalidPDFException') return setError('ไฟล์นี้เสียหรือไม่ใช่ PDF')
      console.error(e)
      setError('เปิดไฟล์นี้ไม่ได้')
    })
    return () => {
      live = false
      save()
      document.removeEventListener('visibilitychange', hide)
      viewer.current?.destroy()
      viewer.current = null
      task?.destroy()
    }
  }, [doc, file])

  useEffect(() => {
    localStorage.setItem(NIGHT, night ? '1' : '0')
    const meta = document.querySelector('meta[name=theme-color]')
    meta?.setAttribute('content', night ? '#000000' : '#ffffff')
    return () => meta?.setAttribute('content', '#ffffff')
  }, [night])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); setBars(true); setSearching(true) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  const show = bars || searching || !pages
  return (
    <div className={`reader${night ? ' night' : ''}${show ? '' : ' bare'}`}>
      <div className="scroll" ref={box} tabIndex={0} aria-label={title(doc.name)} />
      {!pages && !error && !lock && <p className="wait" role="status">กำลังเปิดไฟล์</p>}
      {error && <p className="wait error" role="alert">{error}</p>}
      {searching && pages > 0 ? <Search viewer={viewer.current!} from={page} onClose={() => setSearching(false)} /> : (
        <header className="top">
          <button type="button" aria-label="กลับ" onClick={onBack}><Icon d="m14 6-6 6 6 6" /></button>
          <h1>{title(doc.name)}</h1>
          <button type="button" aria-label="ค้นหาในไฟล์" disabled={!pages} onClick={() => setSearching(true)}><Icon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4 4" /></button>
        </header>
      )}
      {pages > 0 && !searching && (
        <div className="bottom">
          <button type="button" aria-label={night ? 'พื้นขาว' : 'โหมดกลางคืน'} aria-pressed={night} onClick={() => setNight(!night)}><Icon d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" /></button>
          <button type="button" className="count" aria-label={`หน้า ${page} จาก ${pages} ไปหน้าอื่น`} onClick={() => setJump(true)}>{page} / {pages}</button>
          <button type="button" aria-label="ย่อ" disabled={zoom <= 1} onClick={() => viewer.current?.setZoom(zoom / 1.25)}><Icon d="M6 12h12" /></button>
          <button type="button" aria-label="ขยาย" disabled={zoom >= MAX_ZOOM} onClick={() => viewer.current?.setZoom(zoom * 1.25)}><Icon d="M12 6v12M6 12h12" /></button>
        </div>
      )}
      {jump && <Jump page={page} pages={pages} onClose={() => setJump(false)} go={(n) => { viewer.current?.goTo(n); setJump(false) }} />}
      {lock && <Password again={lock.again} onClose={onBack} give={(p) => { setLock(null); lock.give(p) }} />}
    </div>
  )
}

function Jump({ page, pages, go, onClose }: { page: number; pages: number; go: (n: number) => void; onClose: () => void }) {
  const [n, setN] = useState(String(page))
  const submit = (e: FormEvent) => { e.preventDefault(); if (Number(n) >= 1) go(Math.min(pages, Math.round(Number(n)))) }
  return (
    <Sheet title="ไปหน้า" onClose={onClose}>
      <form onSubmit={submit}>
        <label className="amount-field"><span className="note">จาก {pages} หน้า</span>
          <input autoFocus inputMode="numeric" aria-label="เลขหน้า" value={n} onFocus={(e) => e.target.select()} onChange={(e) => setN(e.target.value.replace(/\D/g, ''))} />
        </label>
        {pages > 1 && <input type="range" aria-label="เลื่อนเลือกหน้า" min={1} max={pages} value={Number(n) || 1} onChange={(e) => setN(e.target.value)} />}
        <button className="main" disabled={!(Number(n) >= 1)}>ไป</button>
      </form>
    </Sheet>
  )
}

function Password({ again, give, onClose }: { again: boolean; give: (p: string) => void; onClose: () => void }) {
  const [p, setP] = useState('')
  return (
    <Sheet title="ไฟล์นี้มีรหัสผ่าน" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); give(p) }}>
        <input type="password" autoFocus required aria-label="รหัสผ่านของไฟล์" value={p} onChange={(e) => setP(e.target.value)} />
        {again && <p className="error" role="alert">รหัสผ่านไม่ถูกต้อง</p>}
        <button className="main">เปิดไฟล์</button>
      </form>
    </Sheet>
  )
}

function Search({ viewer, from, onClose }: { viewer: Viewer; from: number; onClose: () => void }) {
  const [words, setWords] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [i, setI] = useState(-1)
  const [state, setState] = useState<'' | 'busy' | 'done' | 'image'>('')
  const start = useRef(from)

  useEffect(() => () => viewer.setHits([], null), [viewer])
  useEffect(() => { viewer.setHits(hits, hits[i] ?? null) }, [viewer, hits, i])
  useEffect(() => {
    setHits([])
    setI(-1)
    setState('')
    if (!words.trim()) return
    const stop = new AbortController()
    const timer = setTimeout(async () => {
      setState('busy')
      const r = await viewer.search(words, stop.signal, setHits).catch(() => [])
      if (r === null || stop.signal.aborted) return
      if (r === 'image') return setState('image')
      setHits(r)
      // Start from the page being read, not from the front of the book.
      if (r.length) setI((k) => (k >= 0 ? k : Math.max(0, r.findIndex((h) => h.page >= start.current))))
      setState('done')
    }, 300)
    return () => { clearTimeout(timer); stop.abort() }
  }, [viewer, words])

  const step = (by: number) => { if (hits.length) setI((k) => (Math.max(k, 0) + by + hits.length) % hits.length) }
  const note = state === 'image' ? 'ไฟล์นี้เป็นภาพสแกน ค้นหาคำไม่ได้'
    : state === 'done' && !hits.length ? 'ไม่พบคำนี้'
      : hits.length ? `${i >= 0 ? `${i + 1} / ` : ''}${hits.length}` : state === 'busy' ? 'กำลังค้นหา' : ''
  return (
    <form className="top find" role="search" onSubmit={(e) => { e.preventDefault(); step(1) }} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <button type="button" aria-label="ปิดการค้นหา" onClick={onClose}><Icon d="M6 6l12 12M18 6 6 18" /></button>
      <input autoFocus aria-label="คำที่จะค้นหา" placeholder="ค้นหาในไฟล์" value={words} onChange={(e) => setWords(e.target.value)} />
      <button type="button" aria-label="คำก่อนหน้า" disabled={!hits.length} onClick={() => step(-1)}><Icon d="m6 14 6-6 6 6" /></button>
      <button type="button" aria-label="คำถัดไป" disabled={!hits.length} onClick={() => step(1)}><Icon d="m6 10 6 6 6-6" /></button>
      <p role="status">{note}</p>
    </form>
  )
}
