import { textIssue } from '../src/fieldRules.js'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function check(condition, status, message) {
  if (!condition) throw new HttpError(status, message)
}

export function text(value, label, maxLength, multiline = false) {
  const issue = textIssue(value, label, maxLength, multiline)
  if (issue) throw new HttpError(400, issue)
  return value.trim()
}

export function only(body, ...fields) {
  check(
    Object.keys(body).every((field) => fields.includes(field)),
    400,
    '不支持的字段，树洞仅接受文字',
  )
}

export async function readBody(request) {
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  check(
    (!origin || origin === new URL(request.url).origin) && (!site || site === 'same-origin' || site === 'none'),
    403,
    '请从树洞页面内操作',
  )
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  check(type === 'application/json', 415, '仅支持文字，不接受文件上传')

  const limit = 32 * 1024
  check(Number(request.headers.get('content-length')) <= limit, 413, '内容过长')
  const reader = request.body?.getReader()
  check(reader, 400, '缺少请求内容')
  const decoder = new TextDecoder()
  let size = 0
  let raw = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new HttpError(413, '内容过长')
    }
    raw += decoder.decode(value, { stream: true })
  }
  let body
  try {
    body = JSON.parse(raw + decoder.decode())
  } catch {
    throw new HttpError(400, '请求格式有误')
  }
  check(body && typeof body === 'object' && !Array.isArray(body), 400, '请求格式有误')
  return body
}
