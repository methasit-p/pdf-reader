import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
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
  private texts = new Map<number, Promise<string>>()
  private sizes: ResizeObserver
  private off = new AbortController()

  private constructor(private box: HTMLElement, private pdf: Pdf, ratio: number, private on: {
    place: (page: number, at: number) => void; zoom: (z: number) => void; tap: () => void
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
      const marks = document.createElement('div')
      marks.className = 'marks'
      p.el.querySelectorAll('canvas').forEach((c) => { c.width = c.height = 0 })
      p.el.replaceChildren(canvas, marks, text)
      p.drawn = width
      p.layer = undefined
      const layer = new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: text, viewport: page.getViewport({ scale }) })
      await layer.render()
      if (job.stop) return
      p.layer = { divs: layer.textDivs, strings: layer.textContentItemsStr }
      this.mark(p)
      if (this.current?.page === p.n) this.showCurrent()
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
    if (!p.layer) return
    const hits = this.hits.filter((h) => h.page === p.n)
    if (!hits.length) return
    const { divs, strings } = p.layer
    const page = p.el.getBoundingClientRect()
    let start = 0
    strings.forEach((s, i) => {
      const from = start
      start += s.length
      const node = divs[i]?.firstChild
      if (!node) return
      for (const h of hits) {
        if (h.to <= from || h.from >= start) continue
        const range = document.createRange()
        range.setStart(node, Math.max(0, h.from - from))
        range.setEnd(node, Math.min(s.length, h.to - from))
        const r = range.getBoundingClientRect()
        const m = document.createElement('i')
        if (h === this.current) m.className = 'now'
        m.style.cssText = `left:${((r.left - page.left) / page.width) * 100}%;top:${((r.top - page.top) / page.height) * 100}%;`
          + `width:${(r.width / page.width) * 100}%;height:${(r.height / page.height) * 100}%`
        box.append(m)
      }
    })
  }

  private showCurrent() {
    const m = this.inner.querySelector('.marks .now')
    if (!m) return false
    const r = m.getBoundingClientRect()
    const b = this.box.getBoundingClientRect()
    if (r.top < b.top + 80 || r.bottom > b.bottom - 100) this.box.scrollTop += r.top - b.top - b.height / 3
    if (r.left < b.left || r.right > b.right) this.box.scrollLeft += r.left - b.left - b.width / 3
    return true
  }

  // ---- Fingers and mouse ----
  private listen() {
    const { box, inner } = this
    const { signal } = this.off
    box.addEventListener('scroll', () => this.later(), { signal, passive: true })

    let pinch: { far: number; x: number; y: number; by: number } | null = null
    let pinchedAt = 0
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    box.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2) return
      const b = box.getBoundingClientRect()
      const x = (e.touches[0].clientX + e.touches[1].clientX) / 2 - b.left
      const y = (e.touches[0].clientY + e.touches[1].clientY) / 2 - b.top
      pinch = { far: spread(e.touches), x, y, by: 1 }
      inner.style.transformOrigin = `${box.scrollLeft + x}px ${box.scrollTop + y}px`
    }, { signal, passive: true })
    box.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return
      e.preventDefault()
      pinch.by = Math.min(MAX_ZOOM / this.zoom, Math.max(1 / this.zoom, spread(e.touches) / pinch.far))
      inner.style.transform = `scale(${pinch.by})`
    }, { signal, passive: false })
    const release = () => {
      if (!pinch) return
      const { x, y, by } = pinch
      pinch = null
      pinchedAt = Date.now()
      inner.style.transform = ''
      if (Math.abs(by - 1) > 0.02) this.setZoom(this.zoom * by, x, y)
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
      if (Date.now() - pinchedAt < 400 || !getSelection()?.isCollapsed) return
      if (!timer) { timer = window.setTimeout(() => { timer = 0; this.on.tap() }, 260); return }
      clearTimeout(timer)
      timer = 0
      const b = box.getBoundingClientRect()
      this.setZoom(this.zoom > 1.05 ? 1 : 2, e.clientX - b.left, e.clientY - b.top)
    }, { signal })
    signal.addEventListener('abort', () => clearTimeout(timer))
  }
}
