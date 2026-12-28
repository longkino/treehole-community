// Stop packaging if an edit overlapped bundling or a lazy game entry is missing.
import { checkControls } from './check-controls.mjs'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { games } from '../src/games/catalog.js'

await checkControls()
const files = readdirSync('dist', { recursive: true })
const missing = readFileSync('dist/404.html', 'utf8')
if (/<script|\/api\//i.test(missing) || !missing.includes('href="/"'))
  throw new Error('404 页面应静态显示返回入口的链接')
for (const name of files) {
  const stat = statSync('dist/' + name)
  if (stat.isFile() && !stat.size) throw new Error('构建产物为空 ' + name)
}
for (const name of ['index', 'CommunityApp', ...games.map((game) => game.id)]) {
  if (!files.some((file) => file.startsWith('assets/' + name + '-') && file.endsWith('.js')))
    throw new Error('缺少入口文件 ' + name)
}
const routes = readFileSync('dist/_headers', 'utf8').trimEnd().split('\n\n')
if (routes.length > 100 || routes.shift()?.includes('Cache-Control'))
  throw new Error('静态资源缓存规则数量或默认值错误')
const immutable = new Set()
for (const rule of routes) {
  const file = rule.split('\n')[0].slice(1)
  if (!files.includes(file) || !/^assets\/[\w.-]+-[\w-]{8}\.(?:js|css|woff2)$/.test(file))
    throw new Error('不能长期缓存 ' + file)
  immutable.add(file)
}
for (const file of files.filter((name) => /^assets\/.*\.(?:css|js)$/.test(name)))
  if (!immutable.has(file)) throw new Error('缺少构建文件的缓存规则 ' + file)
console.log('入口、社区和 ' + games.length + ' 款游戏的构建文件检查通过')
