// The private code stays on this machine. Only the digest and deadline go to the server.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'

const name = process.argv[2]
if (!name || !/^[a-z0-9_-]{1,64}$/.test(name))
  throw new Error('请指定文件名，只用小写字母、数字、下划线或短横线。')
const dir = new URL('../.data/invites/', import.meta.url)
mkdirSync(dir, { recursive: true, mode: 0o700 })
const code = randomBytes(32).toString('base64url')
const hash = createHash('sha256').update(code).digest('base64url')
const expires = Date.now() + 86400000
const options = { flag: 'wx', mode: 0o600 }
writeFileSync(new URL(name + '.txt', dir), code + '\n', options)
writeFileSync(new URL(name + '.binding', dir), hash + ':' + expires + '\n', options)
console.log('私密创建码已写入 .data/invites/' + name + '.txt，有效期至 ' + new Date(expires).toISOString())
console.log('服务端仅配置 .data/invites/' + name + '.binding 的内容。')
