import { expect, test } from 'vitest'
import { letters, locate } from './highlight'

test('keeps Thai vowels and tone marks with their consonant', () => {
  const raw = 'ดื่มน้ำเย็น'
  expect(letters(raw, 0, 1)?.text).toBe('ดื่ม'.slice(0, 3))
  expect(letters(raw, 4, 5)?.text).toBe('น้ำ')
})
test('works backwards and drops blanks at the ends', () => {
  expect(letters('one two three', 8, 3)).toEqual({ from: 4, to: 7, text: 'two' })
  expect(letters('a   b', 1, 4)).toBeNull()
})
test('follows the letters when a newer file moved them', () => {
  const part = { page: 1, from: 4, to: 7, text: 'two' }
  expect(locate('one two', part)).toEqual({ from: 4, to: 7 })
  expect(locate('two zero one two', part)).toEqual({ from: 0, to: 3 })
  expect(locate('nothing', part)).toBeNull()
})
