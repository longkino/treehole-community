import assert from 'node:assert/strict'

// Check the mounted page as well as the JSX source. Report only element
// names so form values, private links and invitation codes cannot enter logs.
export async function checkCustom(page) {
  const unexpected = await page.evaluate(() => {
    const unmanaged = [
      'select, option, optgroup, datalist, dialog, details, summary, progress, meter, fieldset',
      '[title], [popover], [popovertarget], [list], form:not([novalidate])',
      'a:not([data-ui="link"]), label:not([data-ui="label"]), form:not([data-ui="form"])',
      'input:not([data-ui="field"]), input:not([type=text],[type=password])',
      'textarea:not([data-ui="editor"]), button:not([data-ui="button"])',
    ].join(', ')
    const bad = new Set([...document.querySelectorAll(unmanaged)].map((e) => e.localName))
    for (const element of document.querySelectorAll('button, input, textarea')) {
      if (getComputedStyle(element).appearance !== 'none') bad.add(element.localName + ' appearance')
    }
    return [...bad]
  })
  assert.deepEqual(unexpected, [], 'Unexpected browser controls')
}
