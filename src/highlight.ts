export const COLORS = { yellow: 'เหลือง', green: 'เขียว', pink: 'ชมพู', blue: 'ฟ้า' } as const
export type Color = keyof typeof COLORS

/** Letters of a page (offsets in its text items joined together), or a box where there are no letters to follow. */
export interface Part { page: number; from?: number; to?: number; text?: string; box?: [x: number, y: number, w: number, h: number] }
export interface Highlight extends Part { id: string; color: Color }

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

/** Moves a cut between letters so that a Thai vowel or tone mark stays with its consonant. */
export function snap(raw: string, i: number) {
  while (i > 0 && i < raw.length && (/\p{M}/u.test(raw[i]) || raw[i] === '\u0e33' || raw[i] === '\0')) i++
  return i
}

/** The highlighted letters between two cuts, without blanks at the ends. Null when nothing is left. */
export function letters(raw: string, a: number, b: number) {
  let from = snap(raw, Math.min(a, b))
  let to = snap(raw, Math.max(a, b))
  while (from < to && /\s/.test(raw[from])) from++
  while (to > from && /\s/.test(raw[to - 1])) to--
  return from < to ? { from, to, text: raw.slice(from, to) } : null
}

/** Where the letters are now. A newer copy of the file may have moved them. */
export function locate(raw: string, { from = 0, to = 0, text = '' }: Part) {
  if (raw.slice(from, to) === text) return { from, to }
  let best = -1
  for (let i = raw.indexOf(text); text && i >= 0; i = raw.indexOf(text, i + 1)) {
    if (best < 0 || Math.abs(i - from) < Math.abs(best - from)) best = i
  }
  return best < 0 ? null : { from: best, to: best + text.length }
}

/** Some PDFs hold marks that stand for no letter. */
export const quote = (h: Part) => h.text?.replace(/\0/g, '').replace(/\s+/g, ' ')

export const inOrder = (list: Highlight[]) =>
  [...list].sort((a, b) => a.page - b.page || (a.from ?? 0) - (b.from ?? 0) || (a.box?.[1] ?? 0) - (b.box?.[1] ?? 0))
