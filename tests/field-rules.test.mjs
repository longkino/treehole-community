import assert from 'node:assert/strict'
import test from 'node:test'
import { textIssue, passwordIssue } from '../src/fieldRules.js'
import { text } from '../server/http.js'

test('credential lengths use Unicode code points and preserve literal password whitespace', () => {
  for (const valid of [' 七个字加上空格', '🌿'.repeat(8), '🌿'.repeat(128), 'e\u0301'.repeat(4)]) {
    assert.equal(passwordIssue(valid), undefined)
  }
  for (const invalid of [null, 42, {}, '🌿'.repeat(7), '🌿'.repeat(129), 'abcdefg\ud800']) {
    assert.match(passwordIssue(invalid), /8 至 128/)
  }
  assert.equal(textIssue('e\u0301'.repeat(32).normalize('NFC'), '用户名', 32), undefined)
  assert.equal(textIssue('树'.repeat(33), '用户名', 32), '用户名最多 32 个字符')
  assert.equal(textIssue('  ', '用户名', 32), '请输入有效的用户名')
})

test('server still rejects invalid controls and allows multiline text only where intended', () => {
  for (const invalid of [null, '\ud800', 'a\u0000b', 'a\tb', 'a\nb', 'a\rb', 'a\udc00']) {
    assert.throws(() => text(invalid, '名称', 32), { status: 400 })
  }
  const body = '早\n🌱\t晚'
  assert.equal(text('  ' + body + '  ', '正文', 5, true), body)
  assert.throws(() => text(body, '正文', 4, true), { status: 400 })
})
