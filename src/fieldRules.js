// Keep the browser and both server runtimes on the same Unicode boundaries.
// With /u a paired surrogate is a single code point outside this range.
const malformed = /[\ud800-\udfff]/u
export function textIssue(value, label, maximum, multiline = false) {
  if (typeof value !== 'string') return '请输入' + label
  const normalized = value.trim()
  const invalid = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u : /[\u0000-\u001f]/u
  if (!normalized || invalid.test(normalized) || malformed.test(normalized)) return '请输入有效的' + label
  if (normalized.length > maximum * 2 || [...normalized].length > maximum)
    return label + '最多 ' + maximum + ' 个字符'
}
export function passwordIssue(value) {
  // Preserve spaces and all Unicode characters exactly as entered.
  if (typeof value === 'string' && value.length <= 256 && !malformed.test(value)) {
    const length = [...value].length
    if (length >= 8 && length <= 128) return
  }
  return '密码需为 8 至 128 个字符'
}

export function nicknameKey(name) {
  return name
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .normalize('NFKC')
    .toUpperCase()
    .toLowerCase()
    .trim()
    .replace(/\s+/gu, ' ')
}

export function nicknameIssue(value) {
  const issue = textIssue(value, '昵称', 16)
  if (issue) return issue
  if (/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(value) || !/[^\s\p{M}]/u.test(nicknameKey(value))) {
    return '请输入有效的昵称'
  }
}
