import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { COLORS, inOrder, newId, quote, type Color, type Highlight, type Part } from './highlight'
import { saveDoc, title, type Doc } from './library'
import type { Hit } from './search'
import { Icon, Sheet } from './ui'
import { MAX_ZOOM, openPdf, Viewer } from './viewer'

const NIGHT = 'night'
const PEN = 'pen'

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
  const [lights, setLights] = useState<Highlight[]>(doc.lights ?? [])
  const [pen, setPen] = useState<Color | null>(null)
  const [strokes, setStrokes] = useState<string[]>([])
  const [selected, setSelected] = useState<Part[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [listing, setListing] = useState(false)
  const [full, setFull] = useState(false)
  const [error, setError] = useState('')
  /** What gets saved, always the newest. */
  const saved = useRef<Doc>({ ...doc })
  const [lock, setLock] = useState<{ give: (p: string) => void; again: boolean } | null>(null)

  const pickedNow = useRef(picked)
  pickedNow.current = picked
  // Saved at once: a highlight is work, not just a position.
  const change = useCallback((edit: (l: Highlight[]) => Highlight[]) => {
    const next = edit(saved.current.lights ?? [])
    saved.current.lights = next
    setLights(next)
    viewer.current?.setLights(next)
    saveDoc(saved.current).then(() => setFull(false), () => setFull(true))
  }, [])
  const choosePen = (c: Color | null) => {
    setPen(c)
    setPicked(null)
    if (c) localStorage.setItem(PEN, c)
    else setStrokes([])
    getSelection()?.removeAllRanges()
    viewer.current?.setPen(c)
  }
  const recolor = (color: Color) => change((l) => l.map((h) => (h.id === picked ? { ...h, color } : h)))
  const drop = (id: string) => { change((l) => l.filter((h) => h.id !== id)); setStrokes((s) => s.filter((x) => x !== id)); setPicked(null) }
  const lightSelected = (color: Color) => {
    change((l) => [...l, ...selected.map((p) => ({ ...p, id: newId(), color }))])
    getSelection()?.removeAllRanges()
    setSelected([])
  }
  const pickedLight = lights.find((h) => h.id === picked)

  useEffect(() => {
    let live = true
    let task: ReturnType<typeof openPdf> | undefined
    let timer = 0
    const place = saved.current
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
        // A tap beside a highlight only puts its colours away.
        tap: () => { if (pickedNow.current) setPicked(null); else setBars((b) => !b) },
        light: (h) => { change((l) => [...l, h]); setStrokes((s) => [...s, h.id]) },
        pick: setPicked,
        select: (parts) => { setSelected(parts); if (parts.length) setPicked(null) },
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
      v.setLights(place.lights ?? [])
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
  }, [doc, file, change])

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

  const show = bars || searching || !pages || !!pen || !!pickedLight || selected.length > 0
  return (
    <div className={`reader${night ? ' night' : ''}${show ? '' : ' bare'}`}>
      <div className="scroll" ref={box} tabIndex={0} aria-label={title(doc.name)} />
      {!pages && !error && !lock && <p className="wait" role="status">กำลังเปิดไฟล์</p>}
      {error && <p className="wait error" role="alert">{error}</p>}
      {searching && pages > 0 ? <Search viewer={viewer.current!} from={page} onClose={() => setSearching(false)} /> : (
        <header className="top">
          <button type="button" aria-label="กลับ" onClick={onBack}><Icon d="m14 6-6 6 6 6" /></button>
          <h1>{title(doc.name)}</h1>
          {lights.length > 0 && <button type="button" aria-label="รายการไฮไลต์" onClick={() => setListing(true)}><Icon d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" /></button>}
          <button type="button" aria-label="ค้นหาในไฟล์" disabled={!pages} onClick={() => { choosePen(null); setSearching(true) }}><Icon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4 4" /></button>
        </header>
      )}
      {full && <p className="toast error" role="alert">บันทึกไฮไลต์ไม่ได้ พื้นที่ในเครื่องอาจเต็ม</p>}
      {pages > 0 && !searching && (pickedLight ? (
        <div className="bottom" role="group" aria-label="ไฮไลต์นี้">
          <Swatches now={pickedLight.color} choose={recolor} />
          <button type="button" aria-label="ลบไฮไลต์" onClick={() => drop(pickedLight.id)}><Icon d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5" /></button>
          {pen && <button type="button" aria-label="กลับไปที่ปากกา" onClick={() => setPicked(null)}><Icon d="M6 6l12 12M18 6 6 18" /></button>}
        </div>
      ) : selected.length > 0 ? (
        <div className="bottom" role="group" aria-label="ไฮไลต์ข้อความที่เลือก"><Swatches choose={lightSelected} /></div>
      ) : pen ? (
        <div className="bottom" role="group" aria-label="ปากกาไฮไลต์">
          <Swatches now={pen} choose={choosePen} />
          <button type="button" aria-label="เลิกทำ" disabled={!strokes.length} onClick={() => drop(strokes[strokes.length - 1])}><Icon d="M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3" /></button>
          <button type="button" className="count" onClick={() => choosePen(null)}>เสร็จ</button>
        </div>
      ) : (
        <div className="bottom">
          <button type="button" aria-label={night ? 'พื้นขาว' : 'โหมดกลางคืน'} aria-pressed={night} onClick={() => setNight(!night)}><Icon d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" /></button>
          <button type="button" aria-label="ปากกาไฮไลต์" onClick={() => choosePen(readPen())}><Icon d="M4 21h16M8 17l-2-5L15 3l5 5-9 9zM6 12l5 5" /></button>
          <button type="button" className="count" aria-label={`หน้า ${page} จาก ${pages} ไปหน้าอื่น`} onClick={() => setJump(true)}>{page} / {pages}</button>
          <button type="button" aria-label="ย่อ" disabled={zoom <= 1} onClick={() => viewer.current?.setZoom(zoom / 1.25)}><Icon d="M6 12h12" /></button>
          <button type="button" aria-label="ขยาย" disabled={zoom >= MAX_ZOOM} onClick={() => viewer.current?.setZoom(zoom * 1.25)}><Icon d="M12 6v12M6 12h12" /></button>
        </div>
      ))}
      {listing && <Lights lights={lights} onClose={() => setListing(false)} go={(h) => { setListing(false); viewer.current?.showLight(h) }} />}
      {jump && <Jump page={page} pages={pages} onClose={() => setJump(false)} go={(n) => { viewer.current?.goTo(n); setJump(false) }} />}
      {lock && <Password again={lock.again} onClose={onBack} give={(p) => { setLock(null); lock.give(p) }} />}
    </div>
  )
}

const readPen = (): Color => {
  const c = localStorage.getItem(PEN)
  return c && c in COLORS ? c as Color : 'yellow'
}

/** A press must not take the selection away before the colour is used. */
const Swatches = ({ now, choose }: { now?: Color; choose: (c: Color) => void }) => (Object.keys(COLORS) as Color[]).map((c) => (
  <button key={c} type="button" aria-label={`สี${COLORS[c]}`} aria-pressed={now === c} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(c)}><i className={`swatch ${c}`} /></button>
))

function Lights({ lights, go, onClose }: { lights: Highlight[]; go: (h: Highlight) => void; onClose: () => void }) {
  const [copied, setCopied] = useState('')
  const list = inOrder(lights)
  const words = list.filter((h) => h.text)
  const copy = () => navigator.clipboard.writeText(words.map((h) => `หน้า ${h.page}: ${quote(h)}`).join('\n'))
    .then(() => setCopied('คัดลอกแล้ว'), () => setCopied('คัดลอกไม่ได้'))
  return (
    <Sheet title="ไฮไลต์" onClose={onClose}>
      <ul className="rows">
        {list.map((h) => (
          <li key={h.id}><button type="button" className="row" onClick={() => go(h)}>
            <i className={`swatch ${h.color}`} /><span><b className="quote">{quote(h) ?? 'กรอบบนหน้า'}</b><small>หน้า {h.page}</small></span>
          </button></li>
        ))}
      </ul>
      {words.length > 0 && <button type="button" onClick={copy}><span role="status">{copied || 'คัดลอกข้อความทั้งหมด'}</span></button>}
    </Sheet>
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
