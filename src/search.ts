/** Text made easy to compare. `at[i]` is where character i came from. */
export function plain(raw: string) {
  let text = ''
  const at: number[] = []
  let i = 0
  for (const ch of raw) {
    for (const c of ch.normalize('NFKC').toLowerCase()) {
      // PDFs break lines anywhere, and write sara am (ำ) as nikhahit + sara aa, often in another order.
      if (/\s|\0|\u0e4d|\u00ad|\u200b/.test(c)) continue
      text += c
      for (let k = 0; k < c.length; k++) at.push(i)
    }
    i += ch.length
  }
  return { text, at }
}

export interface Hit { page: number; from: number; to: number }

/** Positions are offsets in the page's text items joined together. */
export function find(raw: string, words: string, page: number): Hit[] {
  const needle = plain(words).text
  if (!needle) return []
  const { text, at } = plain(raw)
  const hits: Hit[] = []
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) {
    hits.push({ page, from: at[i], to: at[i + needle.length - 1] + 1 })
  }
  return hits
}
