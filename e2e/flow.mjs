// Walks through the built app in a real browser, with a stand-in for Google.
// Build with VITE_GOOGLE_CLIENT_ID=test first. CHROME=<path to chrome>, PDF=<another file to look at>.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname } from 'node:path'
import { chromium } from 'playwright'

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
// Under a folder, as on GitHub Pages.
const server = createServer((q, r) => {
  const path = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/pdf-reader\//, '') || 'index.html'
  try { const body = readFileSync(`dist/${path}`); r.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }); r.end(body) } catch { r.writeHead(404); r.end() }
}).listen(0)
const URL_ = `http://localhost:${server.address().port}/pdf-reader/`

mkdirSync('shots', { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] })
const maker = await browser.newPage()
// The font is built in, because a build machine may have no Thai font and would write a PDF without Thai text.
const face = (part) => `@font-face{font-family:A;src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource/anuphan/files/anuphan-${part}-400-normal.woff2`, 'base64')})}`
await maker.setContent(`<style>${face('latin').replace('}', ';unicode-range:U+0-7F}')}${face('thai').replace('}', ';unicode-range:U+E00-E7F}')}body{font-family:A}</style>` + '<style>h1{break-before:page}h1:first-child{break-before:auto}</style>' + Array.from({ length: 30 }, (_, i) =>
  `<h1>บทที่ ${i + 1} ฟังก์ชันลอการิทึม</h1><p>ดื่มน้ำก่อนอ่านหน้านี้ ${i === 19 ? 'คำพิเศษอยู่ตรงนี้ needle' : 'เนื้อหา'}</p>`).join(''))
await maker.evaluate(() => document.fonts.ready)
const pdf = await maker.pdf({ format: 'A4' })
await maker.close()
writeFileSync('shots/test.pdf', pdf)

const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
const problems = []
const watch = (p) => { p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => m.type() === 'error' && problems.push(m.text())) }
let downloads = 0
let expired = false
const lists = []
await context.route('https://accounts.google.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: `
  window.google={accounts:{oauth2:{revoke(){},initTokenClient:(o)=>({requestAccessToken(){window.asked=o.scope;setTimeout(()=>o.callback({access_token:'t',expires_in:3600}),30)}})}}}` }))
await context.route('https://www.googleapis.com/**', (r) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization' }
  if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
  if (expired) return r.fulfill({ status: 401, headers: cors, json: {} })
  assert.equal(r.request().headers().authorization, 'Bearer t')
  const u = new URL(r.request().url())
  if (u.pathname.endsWith('/about')) return r.fulfill({ headers: cors, json: { user: { emailAddress: 'me@example.com' } } })
  if (u.searchParams.get('alt') === 'media') { downloads++; return r.fulfill({ headers: cors, contentType: 'application/pdf', body: pdf }) }
  lists.push(u.searchParams)
  const names = ['ข้อสอบกลางภาคฟิสิกส์.pdf', 'cell cycle and cell division.pdf', 'สรุปศาสนาสากล.pdf']
  return r.fulfill({ headers: cors, json: { files: names.map((name, i) => ({ id: `f${i}`, name, size: '2678769', modifiedTime: `2026-12-2${i}T10:00:00Z` })) } })
})

const page = await context.newPage()
watch(page)
const shot = (name) => page.screenshot({ path: `shots/${name}.png` })
const count = () => page.locator('.count').innerText()
const until = (f, what) => page.waitForFunction(f, null, { timeout: 10000 }).catch(() => assert.fail(what))
const step = (s) => console.log('ok', s)

await page.goto(URL_)
await page.getByRole('button', { name: 'เปิดไฟล์ในเครื่อง' }).last().waitFor()
await shot('1-first')
await page.setInputFiles('input[type=file]', { name: 'บทเรียนลอการิทึม.pdf', mimeType: 'application/pdf', buffer: pdf })
await until(() => document.querySelector('.page canvas') && document.querySelector('.count')?.textContent === '1 / 30', 'first page is drawn')
await page.waitForTimeout(300)
await shot('2-reading')
step('opens a file from the device')

await page.locator('.count').click()
await page.getByLabel('เลขหน้า').fill('12')
await shot('3-jump')
await page.getByRole('button', { name: 'ไป', exact: true }).click()
await until(() => document.querySelector('.count')?.textContent === '12 / 30' && document.querySelector('[data-page="12"] canvas'), 'goes to page 12')
await until(() => document.querySelectorAll('.page canvas').length < 9, 'far pages are not drawn')
step('goes to a page and keeps few pages in memory')

const before = await page.evaluate(() => document.querySelector('[data-page="12"]').offsetWidth)
await page.getByRole('button', { name: 'ขยาย' }).click()
await page.getByRole('button', { name: 'ขยาย' }).click()
assert.ok(await page.evaluate(() => document.querySelector('[data-page="12"]').offsetWidth) > before * 1.5)
assert.equal(await count(), '12 / 30')
const cdp = await context.newCDPSession(page)
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
const wide = () => page.evaluate(() => document.querySelector('[data-page="12"]').offsetWidth)
const w1 = await wide()
// Touches reach the page a little after they are sent.
const grown = async (ok, old, what) => { for (let i = 0; i < 50; i++) { if (ok(await wide(), old)) return; await page.waitForTimeout(100) } assert.fail(what) }
await touch('touchStart', [[150, 400], [240, 400]])
for (const d of [10, 20, 30, 40]) await touch('touchMove', [[150 - d, 400], [240 + d, 400]])
await touch('touchEnd', [])
await grown((w, old) => w > old * 1.4, w1, 'pinch enlarges')
await page.waitForTimeout(300)
await touch('touchStart', [[20, 400], [370, 400]])
for (const d of [40, 80, 120, 160]) await touch('touchMove', [[20 + d, 400], [370 - d, 400]])
await touch('touchEnd', [])
await grown((w, old) => w === old, before, 'pinching in fits the page to the screen')
assert.equal(await count(), '12 / 30')
step('zooms by button and by pinch, on the same page')

await page.waitForTimeout(500)
await page.touchscreen.tap(195, 420)
await until(() => document.querySelector('.reader.bare'), 'a tap hides the bars')
await page.waitForTimeout(400)
await page.touchscreen.tap(195, 420)
await until(() => !document.querySelector('.reader.bare'), 'a tap shows the bars')
await page.getByRole('button', { name: 'โหมดกลางคืน' }).click()
await page.waitForTimeout(400)
await shot('4-night')
await page.getByRole('button', { name: 'พื้นขาว' }).click()
step('hides the bars and turns the page dark')

await page.getByRole('button', { name: 'ค้นหาในไฟล์' }).click()
await page.getByLabel('คำที่จะค้นหา').fill('น้ำ')
await until(() => document.querySelector('.find p').textContent === '12 / 30', 'Thai search starts at this page')
await page.getByLabel('คำที่จะค้นหา').fill('NEEDLE')
await until(() => document.querySelector('.find p').textContent === '1 / 1' && document.querySelector('[data-page="20"] .marks .now'), 'finds the one page')
const seen = await page.evaluate(() => { const r = document.querySelector('.now').getBoundingClientRect(); return r.top > 60 && r.bottom < innerHeight && r.width > 20 })
assert.ok(seen, 'the found word is on the screen')
await shot('5-search')
await page.getByRole('button', { name: 'ปิดการค้นหา' }).click()
await page.waitForTimeout(700)
const place = await count()
await page.getByRole('button', { name: 'กลับ' }).click()
await page.getByText('อ่านค้างไว้').waitFor()
assert.equal(await page.locator('.big').innerText(), `หน้า ${place.split(' ')[0]}`)
await shot('6-home')
step('searches Thai and English, and remembers the page')

await page.getByRole('link', { name: 'Drive' }).last().click()
await shot('7-connect')
await page.getByRole('button', { name: 'เชื่อม Google Drive' }).click()
await page.getByText('ข้อสอบกลางภาคฟิสิกส์').waitFor()
assert.equal(await page.evaluate(() => window.asked), 'https://www.googleapis.com/auth/drive.readonly')
assert.equal(lists[0].get('orderBy'), 'recency desc')
await shot('8-drive')
await page.getByLabel('ค้นหาใน Drive').fill("it's")
await page.waitForTimeout(600)
assert.match(lists.at(-1).get('q'), /name contains 'it\\'s'/)
assert.equal(lists.at(-1).get('orderBy'), null)
await page.getByRole('button', { name: /cell cycle/ }).click()
await until(() => document.querySelector('.count')?.textContent === '1 / 30', 'opens from Drive')
await page.getByRole('button', { name: 'กลับ' }).click()
await page.getByRole('button', { name: /cell cycle/ }).click()
await until(() => document.querySelector('.count')?.textContent === '1 / 30', 'opens again')
assert.equal(downloads, 1, 'an unchanged file is not downloaded twice')
await page.getByRole('button', { name: 'กลับ' }).click()
assert.equal(await page.getByLabel('ค้นหาใน Drive').inputValue(), "it's", 'the search is still there after reading')
await page.waitForTimeout(500)
expired = true
await page.getByLabel('ค้นหาใน Drive').fill('x')
await page.getByRole('button', { name: 'เชื่อม Google Drive' }).waitFor()
step('connects to Drive, searches, downloads once, and asks again when the permission runs out')

problems.splice(0, problems.length, ...problems.filter((p) => !p.includes('401')))
await page.evaluate(() => navigator.serviceWorker.ready)
await context.setOffline(true)
server.closeAllConnections()
await page.goto(URL_)
await page.getByRole('button', { name: 'อ่านต่อ' }).click()
await until(() => document.querySelector('.page canvas') && document.querySelector('.count'), 'reads offline')
await context.setOffline(false)
step('opens and reads offline')

await page.getByRole('button', { name: 'กลับ' }).click()
await page.setInputFiles('input[type=file]', { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') })
await page.getByText('ไฟล์นี้เสียหรือไม่ใช่ PDF').waitFor()
await page.getByRole('button', { name: 'กลับ' }).click()
await page.getByRole('button', { name: 'ตัวเลือกของ broken' }).click()
await page.getByRole('button', { name: 'ลบออกจากแอป' }).click()
await page.getByRole('button', { name: 'กดอีกครั้งเพื่อยืนยัน' }).click()
await page.getByRole('button', { name: 'ตัวเลือกของ broken' }).waitFor({ state: 'detached' })
step('explains a broken file and deletes it')

if (process.env.PDF) {
  await page.setInputFiles('input[type=file]', process.env.PDF)
  await until(() => document.querySelector('.page canvas'), 'opens the other file')
  await page.waitForTimeout(800)
  await shot('9-other')
  await page.getByRole('button', { name: 'กลับ' }).click()
}
await page.setViewportSize({ width: 1280, height: 800 })
await page.getByText('อ่านค้างไว้').waitFor()
await shot('10-tablet')
await page.getByRole('button', { name: 'อ่านต่อ' }).click()
await until(() => document.querySelector('.page canvas'), 'reads on a wide screen')
await page.waitForTimeout(500)
await shot('11-tablet-reading')

assert.deepEqual(problems, [])
await browser.close()
server.close()
console.log('all good')
