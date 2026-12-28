// Parse source instead of searching the bundle, which includes unrelated library code.
import { readFileSync, readdirSync } from 'node:fs'
import { parsers } from 'prettier/plugins/typescript'

const widgets = new Set(
  'select option optgroup dialog input textarea button label a fieldset form meter progress details summary datalist'.split(
    ' ',
  ),
)
const popups = new Set(['alert', 'prompt', 'confirm'])
const primitives = new Set(['div', 'input', 'button', 'form', 'label', 'textarea'])
const nativeUI = new Set(['showPicker', 'showModal', 'showPopover', 'togglePopover', 'reportValidity'])
function inspect(node, file, errors) {
  if (!node || typeof node !== 'object') return
  const report = (name) => errors.push(file + ':' + node.loc.start.line + ' 请使用项目组件代替 ' + name)
  if (node.type === 'ImportDeclaration' && node.source.value.startsWith('@ariakit/')) {
    if (file !== 'controls.tsx' && file !== 'Link.js') report('直接导入底层组件')
  }
  if (node.type === 'JSXOpeningElement') {
    const tag = node.name.name
    for (const attr of node.attributes) {
      const name = attr.name?.name
      if (name === 'title' && tag !== 'Modal') report(name)
      if (['popover', 'popoverTarget', 'list', 'dangerouslySetInnerHTML'].includes(name)) report(name)
    }
    if (widgets.has(tag)) report('<' + tag + '>')
  }
  if (node.type === 'JSXMemberExpression' || node.type === 'MemberExpression') {
    const object = node.object.name
    const tag = node.computed ? node.property.value : node.property.name
    if (['Role', 'Primitive'].includes(object)) {
      const allowed = (file === 'controls.tsx' && primitives.has(tag)) || (file === 'Link.js' && tag === 'a')
      if (!allowed) report(object + '.' + tag)
    }
  }
  if (node.type === 'CallExpression') {
    const { callee } = node
    const name = callee.computed ? callee.property.value : (callee.property?.name ?? callee.name)
    const kind = node.arguments[name === 'createElementNS' ? 1 : 0]?.value
    if (popups.has(name) && (!callee.object || ['window', 'globalThis'].includes(callee.object.name)))
      report(name + '()')
    if (nativeUI.has(name)) report(name + '()')
    if (['createElement', 'createElementNS'].includes(name) && widgets.has(kind?.toLowerCase?.())) report(kind)
  }
  for (const [key, child] of Object.entries(node)) {
    if (['loc', 'range', 'comments', 'tokens'].includes(key)) continue
    if (Array.isArray(child)) for (const item of child) inspect(item, file, errors)
    else if (child?.type) inspect(child, file, errors)
  }
}
export async function checkSource(file, code) {
  const errors = []
  inspect(await parsers.typescript.parse(code, { filepath: file }), file, errors)
  if (errors.length) throw new Error(errors.join('\n'))
}
export async function checkControls() {
  for (const file of readdirSync('src', { recursive: true })) {
    if (/\.[jt]sx?$/.test(file)) await checkSource(file, readFileSync('src/' + file, 'utf8'))
  }
  console.log('交互控件检查通过')
}
if (import.meta.main) await checkControls()
