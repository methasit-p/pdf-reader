import config from './config.json'

/** Reading Google Drive straight from the browser. Nothing passes through another server. */
const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID || config.googleClientId
export const hasDrive = !!CLIENT_ID

export interface DriveFile { id: string; name: string; size?: string; modifiedTime: string; mimeType?: string }

export const FOLDER = 'application/vnd.google-apps.folder'
export const isFolder = (f: DriveFile) => f.mimeType === FOLDER
/** Two places that hold no name of their own in Drive's answers. */
export const ROOT = 'root'
export const SHARED = 'shared'
interface TokenReply { access_token?: string; expires_in?: number | string; error?: string }
interface Gis {
  initTokenClient(o: {
    client_id: string; scope: string; login_hint?: string
    callback: (r: TokenReply) => void; error_callback: (e: { type: string }) => void
  }): { requestAccessToken(o?: { prompt?: string }): void }
  revoke(token: string, done?: () => void): void
}
const gis = () => (window as unknown as { google?: { accounts: { oauth2: Gis } } }).google?.accounts.oauth2

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly'
const TOKEN = 'drive-token'
const EMAIL = 'drive-email'

export class NeedSignIn extends Error { constructor() { super('เชื่อม Google Drive อีกครั้ง') } }

function token(): string | null {
  const t = JSON.parse(sessionStorage.getItem(TOKEN) ?? 'null') as { value: string; until: number } | null
  return t && t.until > Date.now() ? t.value : null
}
export const connected = () => !!token()
export const email = () => localStorage.getItem(EMAIL)

let loading: Promise<void> | undefined
/** Load this before the button is pressed: the sign-in window must open directly from the tap. */
export const prepare = () => (loading ??= new Promise<void>((ok, fail) => {
  const s = document.createElement('script')
  s.src = 'https://accounts.google.com/gsi/client'
  s.onload = () => ok()
  s.onerror = () => { loading = undefined; s.remove(); fail(new Error('ต่อ Google ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่')) }
  document.head.append(s)
}))

export async function connect() {
  if (!gis()) await prepare()
  const reply = await new Promise<TokenReply>((ok, fail) => {
    gis()!.initTokenClient({
      client_id: CLIENT_ID, scope: SCOPE, login_hint: email() ?? undefined, callback: ok,
      error_callback: (e) => fail(new Error(e.type === 'popup_failed_to_open'
        ? 'เบราว์เซอร์ปิดกั้นหน้าต่างล็อกอิน อนุญาตป๊อปอัปของเว็บนี้แล้วลองใหม่'
        : 'ยังไม่ได้เชื่อม เลือกบัญชี Google แล้วลองใหม่')),
    }).requestAccessToken({ prompt: '' })
  })
  if (!reply.access_token) throw new Error('Google ไม่อนุญาตให้เชื่อม ตรวจว่าบัญชีนี้อยู่ในรายชื่อผู้ทดสอบ')
  const seconds = Number(reply.expires_in ?? 3600)
  sessionStorage.setItem(TOKEN, JSON.stringify({ value: reply.access_token, until: Date.now() + (seconds - 60) * 1000 }))
  const about = await (await call('about?fields=user(emailAddress)')).json() as { user: { emailAddress: string } }
  localStorage.setItem(EMAIL, about.user.emailAddress)
}

export function disconnect() {
  const t = token()
  if (t) gis()?.revoke(t)
  sessionStorage.removeItem(TOKEN)
  localStorage.removeItem(EMAIL)
}

async function call(path: string, signal?: AbortSignal) {
  const t = token()
  if (!t) throw new NeedSignIn()
  let r: Response
  try {
    r = await fetch(`https://www.googleapis.com/drive/v3/${path}`, { headers: { Authorization: `Bearer ${t}` }, signal })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new Error('ต่อ Google Drive ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่')
  }
  if (r.ok) return r
  if (r.status === 401) { sessionStorage.removeItem(TOKEN); throw new NeedSignIn() }
  if (r.status === 403) throw new Error('Google Drive ไม่อนุญาต ตรวจว่าเปิด Drive API แล้ว และไฟล์นี้ให้ดาวน์โหลดได้')
  if (r.status === 404) throw new Error('ไม่พบไฟล์นี้ใน Drive')
  throw new Error(`Google Drive ตอบกลับผิดพลาด (${r.status}) ลองใหม่อีกครั้ง`)
}

/** `where` is a folder. A search always looks through the whole Drive. */
export async function listFiles(search: string, where: string | null, page: string | undefined, signal: AbortSignal) {
  const word = search.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  const inside = !word && where
  const place = where === SHARED ? 'sharedWithMe = true' : `'${where}' in parents`
  const q = new URLSearchParams({
    q: inside ? `${place} and trashed = false and (mimeType = '${FOLDER}' or mimeType = 'application/pdf')`
      : `mimeType = 'application/pdf' and trashed = false${word && ` and (name contains '${word}' or fullText contains '${word}')`}`,
    fields: 'nextPageToken,files(id,name,size,modifiedTime,mimeType)', pageSize: inside ? '100' : '40',
    supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
  })
  // Drive refuses a sort order together with a search inside the files.
  if (!word) q.set('orderBy', inside ? 'folder,name_natural' : 'recency desc')
  if (page) q.set('pageToken', page)
  return await (await call(`files?${q}`, signal)).json() as { files: DriveFile[]; nextPageToken?: string }
}

export interface Folder { name: string; up: string }
const folders = new Map<string, Folder>([[ROOT, { name: 'ไดรฟ์ของฉัน', up: '' }], [SHARED, { name: 'แชร์กับฉัน', up: '' }]])
export const knownFolder = (id: string) => folders.get(id)
export const rememberFolder = (id: string, f: Folder) => folders.set(id, f)
/** For a folder opened directly, as after a reload. */
export async function readFolder(id: string, signal: AbortSignal) {
  const f = await (await call(`files/${encodeURIComponent(id)}?fields=name,parents&supportsAllDrives=true`, signal)).json() as { name: string; parents?: string[] }
  const folder = { name: f.name, up: f.parents?.[0] ?? ROOT }
  folders.set(id, folder)
  return folder
}

export async function download(f: DriveFile, onPart: (share: number) => void, signal: AbortSignal) {
  const r = await call(`files/${encodeURIComponent(f.id)}?alt=media&supportsAllDrives=true`, signal)
  const total = Number(f.size ?? 0)
  const reader = r.body!.getReader()
  const parts: BlobPart[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    if (total) onPart(Math.min(1, got / total))
  }
  return new Blob(parts, { type: 'application/pdf' })
}
