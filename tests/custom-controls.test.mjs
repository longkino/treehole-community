import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSource } from '../scripts/check-controls.mjs'

test('custom controls reject raw selects, platform dialogs and validation popups', async () => {
  for (const code of [
    '<select><option>1</option></select>',
    '<input type="range" />',
    '<TextField list="rooms" />',
    '<div popover="auto" />',
    '<Button title="1" />',
    'document.createElement("SELECT")',
    'document.createElementNS(ns, "select")',
    'React.createElement("dialog")',
    'const Select = Role.select',
    'import { Role as Custom } from "@ariakit/react-core/role/role"',
    'window["confirm"]("1")',
    'field.showPicker?.()',
    'form.reportValidity()',
  ])
    await assert.rejects(checkSource('screen.tsx', code), /请使用项目组件代替/, code)
  await assert.rejects(checkSource('controls.tsx', '<Role.select />'), /Role.select/)
})

test('allow the shared input primitives and app panels, including form field documentation', async () => {
  await checkSource('controls.tsx', '<Role.input type="password" />')
  await checkSource('Link.js', 'createElement(Role.a, props)')
  await checkSource('screen.tsx', '<Modal title="select"><Button role="option">1</Button></Modal>')
  await checkSource('game.ts', 'document.createElement("canvas")')
})
