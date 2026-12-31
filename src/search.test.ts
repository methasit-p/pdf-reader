import { expect, test } from 'vitest'
import { find, plain } from './search'

const words = (raw: string, q: string) => find(raw, q, 1).map((h) => raw.slice(h.from, h.to))

test('finds text whatever its case and across line breaks', () => {
  expect(words('Cell cy cle and CELL\nCYCLE', 'cell cycle')).toEqual(['Cell cy cle', 'CELL\nCYCLE'])
})
test('finds sara am however the PDF wrote it', () => {
  const typed = 'น้ำ'
  for (const inPdf of ['น้ำ', 'น้ํา', 'นํ้า']) expect(words(`ดื่ม${inPdf}เย็น`, typed)).toEqual([inPdf])
})
test('keeps places right after characters that grow or are two units long', () => {
  expect(words('ﬁ 😀 ลอการิทึม', 'ลอการิทึม')).toEqual(['ลอการิทึม'])
  expect(plain('ﬁx').at).toEqual([0, 0, 1])
})
test('finds nothing for blank words', () => {
  expect(find('abc', '  ', 1)).toEqual([])
})
