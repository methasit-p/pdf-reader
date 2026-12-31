import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { letters, locate, newId, type Color, type Highlight, type Part } from './highlight'
import { find, type Hit } from './search'

pdfjs.GlobalWorkerOptions.workerSrc = worker

export type Pdf = PDFDocumentProxy
export function openPdf(data: ArrayBuffer, onPassword: (give: (password: string) => void, again: boolean) => void) {
  const base = new URL('./pdfjs/', document.baseURI).href
  const task = pdfjs.getDocument({
    data, cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`, isEvalSupported: false,
  })
  task.onPassword = (give: (password: string) => void, reason: number) => onPassword(give, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD)
  return task
}

interface Page {
  n: number
  el: HTMLDivElement
  ratio: number
  /** Width in CSS pixels that the picture on screen was drawn for, 0 when there is none. */
  drawn: number
  busy?: { width: number; stop: boolean; task?: RenderTask }
  layer?: { divs: HTMLElement[]; strings: string[] }
}

export const MAX_ZOOM = 5
const MAX_PIXELS = 12e6
const WIDEST = 900

/** All pages under each other. Only those near the screen are drawn, so a long book stays light. */
export class Viewer {
  private pages: Page[] = []
  private inner = document.createElement('div')
  private zoom = 1
  private frame = 0
  private dead = false
  private hits: Hit[] = []
  private current: Hit | null = null
  private lights: Highlight[] = []
  private draft: Highlight | null = null
  private pen: Color | null = null
  private wanted: string | null = null
  private texts = new Map<number, Promise<string>>()
  private sizes: ResizeObserver
  private off = new AbortController()

  private constructor(private box: HTMLElement, private pdf: Pdf, ratio: number, private on: {
    place: (page: number, at: number) => void; zoom: (z: number) => void; tap: () => void
    /** A stroke of the pen is finished. */
    light: (h: Highlight) => void
    /** A highlight was tapped. */
    pick: (id: string) => void
    /** Letters were selected the system's own way; empty when the selection is gone. */
    select: (parts: Part[]) => void
  }) {
    this.inner.className = 'pages'
    for (let n = 1; n <= pdf.numPages; n++) {
      const el = document.createElement('div')
      el.className = 'page'
      el.dataset.page = String(n)
      this.pages.push({ n, el, ratio, drawn: 0 })
      this.inner.append(el)
    }
    box.replaceChildren(this.inner)
    this.layout()
    let width = box.clientWidth
    this.sizes = new ResizeObserver(() => {
      if (box.clientWidth === width) return this.later()
      width = box.clientWidth
      this.hold(() => this.layout())
    })
    this.sizes.observe(box)
    this.listen()
  }

  static async create(box: HTMLElement, pdf: Pdf, on: Viewer['on']) {
    const first = (await pdf.getPage(1)).getViewport({ scale: 1 })
    return new Viewer(box, pdf, first.height / first.width, on)
  }

  destroy() {
    this.dead = true
    this.off.abort()
    this.sizes.disconnect()
    cancelAnimationFrame(this.frame)
    this.pages.forEach((p) => this.clear(p))
    this.inner.remove()
  }

  private get width() { return Math.min(this.box.clientWidth, WIDEST) * this.zoom }
  private layout() {
    const w = this.width
    for (const p of this.pages) { p.el.style.width = `${w}px`; p.el.style.height = `${w * p.ratio}px` }
    this.later()
  }

  private pageAt(y: number) {
    let lo = 0
    let hi = this.pages.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.pages[mid].el.offsetTop <= y) lo = mid
      else hi = mid - 1
    }
    return this.pages[lo]
  }

  /** Changes sizes while the point at (x, y) of the screen stays on the same spot of the same page. */
  private hold(change: () => void, x = this.box.clientWidth / 2, y = this.box.clientHeight / 3) {
    const { box } = this
    const { el } = this.pageAt(box.scrollTop + y)
    const fx = (box.scrollLeft + x - el.offsetLeft) / el.offsetWidth
    const fy = (box.scrollTop + y - el.offsetTop) / el.offsetHeight
    change()
    box.scrollLeft = el.offsetLeft + fx * el.offsetWidth - x
    box.scrollTop = el.offsetTop + fy * el.offsetHeight - y
  }

  setZoom(z: number, x?: number, y?: number) {
    this.hold(() => { this.zoom = Math.min(MAX_ZOOM, Math.max(1, z)); this.layout() }, x, y)
    this.on.zoom(this.zoom)
  }

  /** The top of a page stops below the bar, whose height is the space above page 1. */
  goTo(page: number, at = 0) {
    const p = this.pages[Math.min(this.pages.length, Math.max(1, page)) - 1]
    this.box.scrollTop = p.el.offsetTop + at * p.el.offsetHeight - (at ? 0 : this.pages[0].el.offsetTop)
    this.later()
  }

  private later() {
    if (!this.frame && !this.dead) this.frame = requestAnimationFrame(() => { this.frame = 0; this.update() })
  }

  private update() {
    const { box } = this
    const top = box.scrollTop
    const tall = box.clientHeight
    if (!tall) return
    // The page under the middle of the screen is the one being read. The last page wins at the very end.
    const end = top + tall >= box.scrollHeight - 2
    const mid = end ? this.pages[this.pages.length - 1] : this.pageAt(top + tall / 2)
    this.on.place(mid.n, Math.max(0, Math.min(1, (top - mid.el.offsetTop) / mid.el.offsetHeight)))
    const w = this.width
    for (const p of this.pages) {
      const a = p.el.offsetTop
      const b = a + p.el.offsetHeight
      if (b > top - tall && a < top + tall * 2) { if (p.drawn !== w && p.busy?.width !== w) this.draw(p, w) }
      else if ((p.drawn || p.busy) && (b < top - tall * 3 || a > top + tall * 4)) this.clear(p)
    }
  }

  private clear(p: Page) {
    if (p.busy) { p.busy.stop = true; p.busy.task?.cancel(); p.busy = undefined }
    p.drawn = 0
    p.layer = undefined
    p.el.querySelectorAll('canvas').forEach((c) => { c.width = c.height = 0 })
    p.el.replaceChildren()
  }

  private async draw(p: Page, width: number) {
    if (p.busy) { p.busy.stop = true; p.busy.task?.cancel() }
    const job: NonNullable<Page['busy']> = (p.busy = { width, stop: false })
    try {
      const page = await this.pdf.getPage(p.n)
      if (job.stop) return
      const base = page.getViewport({ scale: 1 })
      const ratio = base.height / base.width
      if (Math.abs(ratio - p.ratio) > 0.001) this.hold(() => { p.ratio = ratio; p.el.style.height = `${width * ratio}px` })
      const scale = width / base.width
      const sharp = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (width * width * ratio)))
      const canvas = document.createElement('canvas')
      const viewport = page.getViewport({ scale: scale * sharp })
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      job.task = page.render({ canvasContext: canvas.getContext('2d')!, viewport })
      await job.task.promise
      if (job.stop) return
      const text = document.createElement('div')
      text.className = 'text'
      text.style.setProperty('--scale-factor', String(scale))
      const paint = document.createElement('div')
      paint.className = 'paint'
      const marks = document.createElement('div')
      marks.className = 'marks'
      p.el.querySelectorAll('canvas').forEach((c) => { c.width = c.height = 0 })
      p.el.replaceChildren(canvas, paint, marks, text)
      p.drawn = width
      p.layer = undefined
      const layer = new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: text, viewport: page.getViewport({ scale }) })
      await layer.render()
      if (job.stop) return
      p.layer = { divs: layer.textDivs, strings: layer.textContentItemsStr }
      this.mark(p)
      this.paint(p)
      if (this.current?.page === p.n) this.showCurrent()
      if (this.lights.some((h) => h.id === this.wanted && h.page === p.n)) this.reveal()
    } catch (e) {
      if ((e as Error).name !== 'RenderingCancelledException' && !job.stop) {
        console.error(e)
        p.drawn = width
        if (!p.el.firstChild) p.el.textContent = `แสดงหน้า ${p.n} ไม่ได้`
      }
    } finally {
      if (p.busy === job) p.busy = undefined
      if (!this.dead) this.later()
    }
  }

  // ---- Search ----
  private text(n: number) {
    let t = this.texts.get(n)
    if (!t) {
      t = this.pdf.getPage(n).then((p) => p.getTextContent())
        .then((c) => c.items.map((i) => ('str' in i ? i.str : '')).join(''))
      this.texts.set(n, t)
    }
    return t
  }

  /** Null when stopped, 'image' when no page holds any text. */
  async search(words: string, signal: AbortSignal, onPart: (hits: Hit[]) => void): Promise<Hit[] | 'image' | null> {
    const hits: Hit[] = []
    let any = false
    for (const { n } of this.pages) {
      const raw = await this.text(n)
      if (signal.aborted || this.dead) return null
      any ||= !!raw.trim()
      const more = find(raw, words, n)
      if (more.length) { hits.push(...more); onPart(hits.slice()) }
    }
    return any ? hits : 'image'
  }

  setHits(hits: Hit[], current: Hit | null) {
    const moved = current && current !== this.current
    this.hits = hits
    this.current = current
    this.pages.forEach((p) => this.mark(p))
    if (moved && !this.showCurrent()) this.goTo(current.page)
  }

  private mark(p: Page) {
    const box = p.el.querySelector('.marks')
    if (!box) return
    box.replaceChildren()
    for (const h of this.hits) {
      if (h.page !== p.n) continue
      const parts = this.cover(p, h.from, h.to)
      if (h === this.current) parts.forEach((m) => { m.className = 'now' })
      box.append(...parts)
    }
  }

  /** One element over each run of letters, placed in shares of the page so that it zooms along. */
  private cover(p: Page, first: number, last: number) {
    const parts: HTMLElement[] = []
    if (!p.layer) return parts
    const { divs, strings } = p.layer
    const page = p.el.getBoundingClientRect()
    let start = 0
    strings.forEach((s, i) => {
      const from = start
      start += s.length
      const node = divs[i]?.firstChild
      if (!node || last <= from || first >= start) return
      const range = document.createRange()
      range.setStart(node, Math.max(0, first - from))
      range.setEnd(node, Math.min(s.length, last - from))
      const r = range.getBoundingClientRect()
      parts.push(piece((r.left - page.left) / page.width, (r.top - page.top) / page.height, r.width / page.width, r.height / page.height))
    })
    return parts
  }

  private showCurrent() { return this.bring('.marks .now') }

  private bring(what: string) {
    const m = this.inner.querySelector(what)
    if (!m) return false
    const r = m.getBoundingClientRect()
    const b = this.box.getBoundingClientRect()
    if (r.top < b.top + 80 || r.bottom > b.bottom - 100) this.box.scrollTop += r.top - b.top - b.height / 3
    if (r.left < b.left || r.right > b.right) this.box.scrollLeft += r.left - b.left - b.width / 3
    return true
  }

  // ---- Highlights ----
  setLights(list: Highlight[]) {
    this.lights = list
    this.pages.forEach((p) => this.paint(p))
  }

  /** With a pen, one finger highlights and two fingers move the page. */
  setPen(color: Color | null) {
    this.pen = color
    this.box.classList.toggle('marking', !!color)
  }

  showLight(h: Highlight) {
    this.wanted = h.id
    if (!this.reveal()) this.goTo(h.page, h.box ? Math.max(0.001, h.box[1] - 0.1) : 0)
  }
  private reveal() {
    const there = this.bring(`.paint [data-id="${this.wanted}"] i`)
    if (there) this.wanted = null
    return there
  }

  private paint(p: Page) {
    const layer = p.el.querySelector('.paint')
    if (!layer) return
    layer.replaceChildren()
    const raw = p.layer?.strings.join('')
    for (const h of this.draft ? [...this.lights, this.draft] : this.lights) {
      if (h.page !== p.n) continue
      const at = raw !== undefined && !h.box ? locate(raw, h) : null
      const parts = h.box ? [piece(...h.box)] : at ? this.cover(p, at.from, at.to) : []
      if (!parts.length) continue
      const group = document.createElement('b')
      group.className = h.color
      group.dataset.id = h.id
      group.append(...parts)
      layer.append(group)
    }
  }

  private lightAt(x: number, y: number) {
    let id: string | undefined
    this.inner.querySelectorAll<HTMLElement>('.paint i').forEach((i) => {
      const r = i.getBoundingClientRect()
      // A line of small print is thinner than a fingertip.
      const extra = Math.max(0, (24 - r.height) / 2)
      if (x >= r.left && x <= r.right && y >= r.top - extra && y <= r.bottom + extra) id = i.parentElement!.dataset.id
    })
    return id
  }

  /** The cut between letters nearest to a point. Null when `near` is asked for and no letters are close. */
  private cutAt(p: Page, x: number, y: number, near: boolean) {
    if (!p.layer) return null
    const { divs, strings } = p.layer
    let best = -1
    let score = Infinity
    let start = 0
    let base = 0
    strings.forEach((s, i) => {
      const from = start
      start += s.length
      if (!s.trim() || !divs[i]?.firstChild) return
      const r = divs[i].getBoundingClientRect()
      const dx = Math.max(r.left - x, 0, x - r.right)
      const dy = Math.max(r.top - y, 0, y - r.bottom)
      if (near && (dx > 16 || dy > 10)) return
      if (dy * 4 + dx < score) { score = dy * 4 + dx; best = i; base = from }
    })
    if (best < 0) return null
    const range = document.createRange()
    const node = divs[best].firstChild!
    range.setStart(node, 0)
    const right = (k: number) => { range.setEnd(node, k); return k ? range.getBoundingClientRect().right : divs[best].getBoundingClientRect().left }
    let lo = 0
    let hi = strings[best].length
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (right(mid) <= x) lo = mid; else hi = mid }
    return base + (x - right(lo) < right(hi) - x ? lo : hi)
  }

  private selected(): Part[] {
    const s = getSelection()
    if (!s || s.isCollapsed || !s.rangeCount) return []
    const range = s.getRangeAt(0)
    if (!this.inner.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== this.inner) return []
    const parts: Part[] = []
    for (const p of this.pages) {
      if (!p.layer || !range.intersectsNode(p.el)) continue
      let start = 0
      let from = Infinity
      let to = 0
      p.layer.strings.forEach((str, i) => {
        const node = p.layer!.divs[i]?.firstChild
        if (node && str && range.intersectsNode(node)) {
          const a = node === range.startContainer ? range.startOffset : 0
          const b = node === range.endContainer ? range.endOffset : str.length
          if (b > a) { from = Math.min(from, start + a); to = Math.max(to, start + b) }
        }
        start += str.length
      })
      const found = to > from && letters(p.layer.strings.join(''), from, to)
      if (found) parts.push({ page: p.n, ...found })
    }
    return parts
  }

  private listenPen(signal: AbortSignal) {
    const { box } = this
    let stroke: { p: Page; id: number; x: number; y: number; cut: number | null } | null = null
    const drop = () => {
      const p = stroke?.p
      stroke = null
      this.draft = null
      if (p) this.paint(p)
    }
    box.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary) return drop()
      const el = (e.target as Element).closest<HTMLElement>('.page')
      if (!this.pen || e.button || !el) return
      const p = this.pages[Number(el.dataset.page) - 1]
      stroke = { p, id: e.pointerId, x: e.clientX, y: e.clientY, cut: this.cutAt(p, e.clientX, e.clientY, true) }
    }, { signal })
    box.addEventListener('pointermove', (e) => {
      if (!stroke || !this.pen || e.pointerId !== stroke.id) return
      const { p, x, y, cut } = stroke
      if (!this.draft && Math.hypot(e.clientX - x, e.clientY - y) < 6) return
      if (!this.draft) box.setPointerCapture(e.pointerId)
      const common = { id: this.draft?.id ?? newId(), color: this.pen, page: p.n }
      if (cut !== null) {
        const found = letters(p.layer!.strings.join(''), cut, this.cutAt(p, e.clientX, e.clientY, false)!)
        if (found) this.draft = { ...common, ...found }
      } else {
        const r = p.el.getBoundingClientRect()
        const share = (v: number) => Math.min(1, Math.max(0, v))
        const [x1, x2] = [share((x - r.left) / r.width), share((e.clientX - r.left) / r.width)]
        const [y1, y2] = [share((y - r.top) / r.height), share((e.clientY - r.top) / r.height)]
        // A straight stroke is as thick as a line of print.
        const h = Math.max(Math.abs(y2 - y1), 0.018)
        this.draft = { ...common, box: [Math.min(x1, x2), Math.min((y1 + y2 - h) / 2, 1 - h), Math.abs(x2 - x1), h] }
      }
      this.paint(p)
    }, { signal })
    box.addEventListener('pointerup', (e) => {
      if (!stroke || e.pointerId !== stroke.id) return
      const { draft } = this
      const tiny = draft?.box && draft.box[2] < 0.01
      drop()
      if (draft) this.quietUntil = Date.now() + 350
      if (draft && !tiny) this.on.light(draft)
    }, { signal })
    box.addEventListener('pointercancel', drop, { signal })

    let had = false
    document.addEventListener('selectionchange', () => {
      const parts = this.selected()
      // The tap that ends a selection does nothing else.
      if (had && !parts.length) this.quietUntil = Date.now() + 350
      if (had || parts.length) this.on.select(parts)
      had = parts.length > 0
    }, { signal })
  }
  /** Until then a click belongs to a gesture that is already over. */
  private quietUntil = 0

  // ---- Fingers and mouse ----
  private listen() {
    const { box, inner } = this
    const { signal } = this.off
    box.addEventListener('scroll', () => this.later(), { signal, passive: true })

    this.listenPen(signal)

    let pinch: { far: number; x: number; y: number; by: number; dx: number; dy: number } | null = null
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const middle = (t: TouchList) => {
      const b = box.getBoundingClientRect()
      return { x: (t[0].clientX + t[1].clientX) / 2 - b.left, y: (t[0].clientY + t[1].clientY) / 2 - b.top }
    }
    box.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2) return
      const { x, y } = middle(e.touches)
      pinch = { far: spread(e.touches), x, y, by: 1, dx: 0, dy: 0 }
      inner.style.transformOrigin = `${box.scrollLeft + x}px ${box.scrollTop + y}px`
    }, { signal, passive: true })
    box.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return
      e.preventDefault()
      pinch.by = Math.min(MAX_ZOOM / this.zoom, Math.max(1 / this.zoom, spread(e.touches) / pinch.far))
      const now = middle(e.touches)
      pinch.dx = now.x - pinch.x
      pinch.dy = now.y - pinch.y
      inner.style.transform = `translate(${pinch.dx}px, ${pinch.dy}px) scale(${pinch.by})`
    }, { signal, passive: false })
    const release = () => {
      if (!pinch) return
      const { x, y, by, dx, dy } = pinch
      pinch = null
      this.quietUntil = Date.now() + 400
      inner.style.transform = ''
      if (Math.abs(by - 1) > 0.02) this.setZoom(this.zoom * by, x, y)
      box.scrollLeft -= dx
      box.scrollTop -= dy
    }
    box.addEventListener('touchend', release, { signal })
    box.addEventListener('touchcancel', release, { signal })

    box.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const b = box.getBoundingClientRect()
      this.setZoom(this.zoom * Math.exp(-e.deltaY / 300), e.clientX - b.left, e.clientY - b.top)
    }, { signal, passive: false })

    let timer = 0
    box.addEventListener('click', (e) => {
      if (Date.now() < this.quietUntil || !getSelection()?.isCollapsed) return
      const id = this.lightAt(e.clientX, e.clientY)
      if (id && !timer) return this.on.pick(id)
      if (this.pen) return
      if (!timer) { timer = window.setTimeout(() => { timer = 0; this.on.tap() }, 260); return }
      clearTimeout(timer)
      timer = 0
      const b = box.getBoundingClientRect()
      this.setZoom(this.zoom > 1.05 ? 1 : 2, e.clientX - b.left, e.clientY - b.top)
    }, { signal })
    signal.addEventListener('abort', () => clearTimeout(timer))
  }
}

function piece(x: number, y: number, w: number, h: number) {
  const el = document.createElement('i')
  el.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%`
  return el
}
