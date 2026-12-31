import { useEffect, useState } from 'react'
import { connect, connected, disconnect, email, hasDrive, listFiles, NeedSignIn, prepare, type DriveFile } from './drive'
import { sizeText, title } from './library'
import { Emoji, emojiOf } from './ui'

const day = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })

// Coming back from a file shows the same search and list again.
let last: { words: string; files: DriveFile[] | null; next?: string } = { words: '', files: null }

export function DrivePage({ open }: { open: (f: DriveFile) => void }) {
  const [on, setOn] = useState(connected)
  const [words, setWords] = useState(last.words)
  const [files, setFiles] = useState(last.files)
  const [next, setNext] = useState(last.next)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { last = { words, files, next } }, [words, files, next])
  useEffect(() => { if (hasDrive && !on) prepare().catch((e: Error) => setError(e.message)) }, [on])

  const fail = (e: unknown) => {
    if ((e as Error).name === 'AbortError') return
    if (e instanceof NeedSignIn) setOn(false)
    else setError((e as Error).message)
  }
  useEffect(() => {
    if (!on) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      setError('')
      listFiles(words, undefined, stop.signal).then((r) => { setFiles(r.files); setNext(r.nextPageToken) }).catch(fail)
    }, words ? 350 : 0)
    return () => { clearTimeout(timer); stop.abort() }
  }, [on, words])

  const more = async () => {
    setBusy(true)
    try {
      const r = await listFiles(words, next, new AbortController().signal)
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
      <h1 className="brand">Google Drive</h1>
      <input type="search" aria-label="ค้นหาใน Drive" placeholder="ชื่อไฟล์หรือคำในไฟล์" value={words} onChange={(e) => setWords(e.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      {!files && !error && <p className="empty" role="status">กำลังโหลดรายการ</p>}
      {files?.length === 0 && <p className="empty">{words ? `ไม่พบ PDF ที่ตรงกับ “${words}”` : 'ยังไม่มี PDF ใน Drive นี้'}</p>}
      <ul className="rows">
        {files?.map((f) => (
          <li key={f.id}>
            <button type="button" className="row" onClick={() => open(f)}>
              <Emoji>{emojiOf(f.name)}</Emoji>
              <span><b>{title(f.name)}</b><small>{day.format(new Date(f.modifiedTime))}{f.size && ` · ${sizeText(Number(f.size))}`}</small></span>
            </button>
          </li>
        ))}
      </ul>
      {next && <div className="actions middle"><button type="button" disabled={busy} onClick={more}>{busy ? 'กำลังโหลด' : 'ดูเพิ่ม'}</button></div>}
      <p className="account"><small>{email()}</small><button type="button" className="quiet" onClick={() => { disconnect(); setFiles(null); setWords(''); setNext(undefined); setOn(false) }}>เลิกเชื่อม</button></p>
    </section>
  )
}
