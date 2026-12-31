import { useEffect, useState } from 'react'
import {
  connect, connected, disconnect, email, hasDrive, isFolder, knownFolder, listFiles, NeedSignIn, prepare, readFolder, rememberFolder, ROOT, SHARED, type DriveFile,
} from './drive'
import { sizeText, title } from './library'
import { Emoji, emojiOf, Icon } from './ui'

const day = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })

// Coming back from a file or a folder shows the same search and list again.
interface View { words: string; files: DriveFile[] | null; next?: string }
const views = new Map<string, View>()

/** `where` is null for the newest files of the whole Drive, or a folder. */
export function DrivePage({ where, open }: { where: string | null; open: (f: DriveFile) => void }) {
  const last = views.get(where ?? '')
  const [folder, setFolder] = useState(where ? knownFolder(where) : undefined)
  const [on, setOn] = useState(connected)
  const [words, setWords] = useState(last?.words ?? '')
  const [files, setFiles] = useState(last?.files ?? null)
  const [next, setNext] = useState(last?.next)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { views.set(where ?? '', { words, files, next }) }, [where, words, files, next])
  useEffect(() => { if (hasDrive && !on) prepare().catch((e: Error) => setError(e.message)) }, [on])

  const fail = (e: unknown) => {
    if ((e as Error).name === 'AbortError') return
    if (e instanceof NeedSignIn) setOn(false)
    else setError((e as Error).message)
  }
  useEffect(() => {
    if (!on || !where || folder) return
    const stop = new AbortController()
    readFolder(where, stop.signal).then(setFolder).catch(fail)
    return () => stop.abort()
  }, [on, where, folder])
  useEffect(() => {
    if (!on) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      setError('')
      listFiles(words, where, undefined, stop.signal).then((r) => { setFiles(r.files); setNext(r.nextPageToken) }).catch(fail)
    }, words ? 350 : 0)
    return () => { clearTimeout(timer); stop.abort() }
  }, [on, where, words])

  const more = async () => {
    setBusy(true)
    try {
      const r = await listFiles(words, where, next, new AbortController().signal)
      setFiles((f) => [...(f ?? []), ...r.files.filter((x) => !f?.some((y) => y.id === x.id))])
      setNext(r.nextPageToken)
    } catch (e) { fail(e) }
    setBusy(false)
  }
  const signIn = async () => {
    setBusy(true)
    setError('')
    try { await connect(); setOn(true) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }

  const inside = !!where && !words.trim()

  if (!hasDrive) {
    return (
      <section className="first">
        <h1>ยังไม่ได้ตั้งค่า Drive</h1>
        <p>ใส่ Google Client ID ในไฟล์ src/config.json ตามขั้นตอนใน README ระหว่างนี้เปิดไฟล์ในเครื่องได้ตามปกติ</p>
      </section>
    )
  }
  if (!on) {
    return (
      <section className="first">
        <h1>Google Drive</h1>
        <p>แอปขอสิทธิ์อ่านอย่างเดียว แก้หรือลบไฟล์ใน Drive ไม่ได้ และไฟล์ส่งตรงจาก Google มาที่เครื่องนี้</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="main" disabled={busy} onClick={signIn}>{busy ? 'กำลังเชื่อม' : 'เชื่อม Google Drive'}</button>
      </section>
    )
  }
  return (
    <section>
      <div className="tabs" role="group" aria-label="วิธีดูไฟล์">
        <a className="pill" href="#drive" aria-current={where ? undefined : 'true'}>ทั้งหมด</a>
        <a className="pill" href={`#drive/${ROOT}`} aria-current={where ? 'true' : undefined}>โฟลเดอร์</a>
      </div>
      <input type="search" aria-label="ค้นหาใน Drive" placeholder="ค้นทั้ง Drive" value={words} onChange={(e) => setWords(e.target.value)} />
      {inside && (
        <div className="where">
          {folder?.up && <a href={`#drive/${folder.up}`} aria-label="ขึ้นไปหนึ่งชั้น"><Icon d="m14 6-6 6 6 6" /></a>}
          <h1>{folder?.name ?? 'โฟลเดอร์'}</h1>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {!files && !error && <p className="empty" role="status">กำลังโหลดรายการ</p>}
      {files?.length === 0 && <p className="empty">{words ? `ไม่พบ PDF ที่ตรงกับ “${words}”` : where ? 'ไม่มีโฟลเดอร์หรือ PDF ในนี้' : 'ยังไม่มี PDF ใน Drive นี้'}</p>}
      <ul className="rows">
        {where === ROOT && inside && files && (
          <li><a className="row" href={`#drive/${SHARED}`}><Emoji>👥</Emoji><span><b>แชร์กับฉัน</b></span><Icon d="m10 6 6 6-6 6" /></a></li>
        )}
        {files?.map((f) => (isFolder(f) ? (
          <li key={f.id}>
            <a className="row" href={`#drive/${f.id}`} onClick={() => rememberFolder(f.id, { name: f.name, up: where ?? ROOT })}>
              <Emoji>📁</Emoji><span><b>{f.name}</b></span><Icon d="m10 6 6 6-6 6" />
            </a>
          </li>
        ) : (
          <li key={f.id}>
            <button type="button" className="row" onClick={() => open(f)}>
              <Emoji>{emojiOf(f.name)}</Emoji>
              <span><b>{title(f.name)}</b><small>{day.format(new Date(f.modifiedTime))}{f.size && ` · ${sizeText(Number(f.size))}`}</small></span>
            </button>
          </li>
        )))}
      </ul>
      {next && <div className="actions middle"><button type="button" disabled={busy} onClick={more}>{busy ? 'กำลังโหลด' : 'ดูเพิ่ม'}</button></div>}
      <p className="account"><small>{email()}</small><button type="button" className="quiet" onClick={() => { disconnect(); views.clear(); setFiles(null); setWords(''); setNext(undefined); setOn(false) }}>เลิกเชื่อม</button></p>
    </section>
  )
}
