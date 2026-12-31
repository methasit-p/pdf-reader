import { useEffect, useRef, useState, type ReactNode } from 'react'

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className="sheet" aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose() }}>
      <div className="sheet-body">
        <header><h2>{title}</h2><button type="button" className="quiet" onClick={onClose}>ปิด</button></header>
        {children}
      </div>
    </dialog>
  )
}

/** Asks once more in place, instead of a browser pop-up. */
export function DeleteButton({ label, onDelete }: { label: string; onDelete: () => void }) {
  const [sure, setSure] = useState(false)
  return (
    <button type="button" className="danger" onBlur={() => setSure(false)} onClick={() => (sure ? onDelete() : setSure(true))}>
      {sure ? 'กดอีกครั้งเพื่อยืนยัน' : label}
    </button>
  )
}

export const Icon = ({ d }: { d: string }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
export const Emoji = ({ children }: { children: string }) => <i className="emoji" aria-hidden="true" data-e={children} />

/** Picked from words in the file's name. */
const GUESS: [RegExp, string][] = [
  [/ข้อสอบ|กลางภาค|ปลายภาค|exam|midterm|final|quiz/i, '📝'], [/ฟิสิกส์|physics/i, '🧲'], [/เคมี|chem/i, '🧪'],
  [/ชีว|เซลล์|cell|bio/i, '🧬'], [/คณิต|ฟังก์ชัน|ฟังก์ขัน|ลอการิทึม|แคลคูลัส|math|calculus/i, '📐'],
  [/ศาสนา|ประวัติศาสตร์|สังคม|history/i, '🏛️'], [/ดาว|ดาราศาสตร์|โลก|astro/i, '🔭'], [/อังกฤษ|english|tense|grammar/i, '🔤'],
  [/ใบเสร็จ|บิล|receipt|invoice/i, '🧾'], [/หนังสือ|book/i, '📚'],
]
export const emojiOf = (name: string) => GUESS.find(([re]) => re.test(name))?.[1] ?? '📄'

/** An open book with what this app does around it. */
export const Cover = () => (
  <div className="cover" aria-hidden="true">
    {['อ่านต่อ', 'ชีท', 'ข้อสอบ', 'หนังสือ', 'สรุป'].map((l) => <span key={l}>{l}</span>)}
    <svg viewBox="0 0 160 132"><path d="M80 40C64 26 40 24 12 28v84c28-4 52-2 68 12 16-14 40-16 68-12V28c-28-4-52-2-68 12zM80 40v84M28 48c14-1 26 1 36 7M28 66c14-1 26 1 36 7M28 84c14-1 26 1 36 7M132 48c-14-1-26 1-36 7M132 66c-14-1-26 1-36 7M132 84c-14-1-26 1-36 7" /></svg>
  </div>
)
