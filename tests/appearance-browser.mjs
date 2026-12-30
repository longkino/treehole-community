// Measure both workspace themes at common widths using an isolated loopback database.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const widths = [320, 375, 768, 841, 1024, 1440]
const snapshots = process.env.WORKSPACE_PREVIEW ? await mkdtemp(join(tmpdir(), 'treehole-appearance-')) : null
const creation = creationCode()
const credentials = {
  username: 'appearance-' + creationCode().slice(0, 12),
  password: creationCode(),
}
const content = '测量页面尺寸时的示例树洞正文。'
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [creation] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let phase = 'initializing the local workspace'

async function request(context, path, data) {
  const response = await context.request.post(origin + '/api/' + path, {
    headers: { origin },
    data,
  })
  assert.equal(response.status(), 200, path)
  return response.json()
}

async function measure(theme) {
  const themeId = theme === 'VS Code' ? 'vscode' : theme.toLowerCase()
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  await context.addInitScript((value) => localStorage.setItem('treehole-theme', value), themeId)
  await request(context, 'login', credentials)
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const externalRequests = []
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== origin) externalRequests.push(new URL(request.url()).origin)
  })
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.goto(origin)
  await page.locator('.feed').waitFor()
  await page.locator('.feed .post').filter({ hasText: content }).waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), themeId)

  const snapshot = async (label) => {
    if (!snapshots) return
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({
      path: join(snapshots, themeId + '-' + label + '.png'),
      animations: 'disabled',
    })
  }
  const checkWidth = async (width, state) => {
    phase = [theme, state, width].join(' ')
    await page.setViewportSize({ width, height: width < 600 ? 720 : 900 })
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const result = await page.evaluate(() => {
      const rect = (selector) => {
        const element = document.querySelector(selector)
        if (!element) return null
        const box = element.getBoundingClientRect()
        return {
          width: Math.round(box.width),
          height: Math.round(box.height),
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
        }
      }
      return {
        viewport: innerWidth,
        page: {
          clientWidth: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
        },
        rail: rect('.rail'),
        threadNav: rect('.thread-nav'),
        topInner: rect('.top-inner'),
        commentForm: rect('.comment-form'),
        technicalNote: rect('.technical-note'),
        threadView: rect('.thread-view'),
      }
    })
    assert.ok(
      result.page.scrollWidth <= result.page.clientWidth + 1,
      theme + ' ' + state + ' page overflow at ' + width,
    )
    for (const selector of ['.thread-view', '.comment-form']) {
      const value = selector === '.thread-view' ? result.threadView : result.commentForm
      if (value)
        assert.ok(
          value.scrollWidth <= value.clientWidth + 1,
          theme + ' ' + state + ' ' + selector + ' overflow at ' + width,
        )
    }
    if (width === 1440 && state === 'feed' && theme === 'Codex') {
      assert.ok(result.rail && Math.abs(result.rail.width - 300) <= 1, 'Codex rail should be near 300px')
    }
    if (width === 1440 && state === 'feed' && theme === 'Confluence') {
      assert.ok(result.rail && Math.abs(result.rail.width - 320) <= 1, 'Confluence rail should be near 320px')
      assert.ok(
        result.topInner && Math.abs(result.topInner.height - 48) <= 2,
        'Confluence top bar should be 48px high',
      )
      assert.ok(
        result.technicalNote && Math.abs(result.technicalNote.width - 760) <= 2,
        'Confluence article should be 760px wide',
      )
    }
    if (width === 1440 && state === 'thread' && theme === 'Codex') {
      assert.ok(
        result.threadNav && Math.abs(result.threadNav.width - 300) <= 1,
        'Codex thread navigation should be near 300px',
      )
      assert.ok(
        result.commentForm && Math.abs(result.commentForm.width - 744) <= 1,
        'Codex comment form should be near 744px',
      )
      assert.ok(
        result.commentForm && Math.abs(result.commentForm.height - 98) <= 1,
        'Codex comment form should be near 98px high',
      )
    }
    if (state === 'thread' && theme === 'Codex') {
      assert.ok(
        await page.locator('.comment-form').evaluate((form) => {
          const send = form.querySelector('.primary').getBoundingClientRect()
          return [...form.querySelectorAll('.codex-tools > *')].every(
            (el) => el.getBoundingClientRect().right <= send.left + 1,
          )
        }),
        'Codex controls must not overlap send',
      )
    }
    if (state === 'thread' && theme === 'Confluence') {
      assert.equal(await page.locator('.wiki-reader .technical-note').isVisible(), width > 840)
      assert.ok(await page.locator('.thread-view .conversation').isVisible())
    }
    if (state === 'feed' && theme === 'Codex') {
      assert.ok(
        await page
          .locator('.cx-compose .prompt-tools')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.clientHeight < 42),
      )
    }
    if (snapshots) console.log(JSON.stringify({ theme, state, ...result }))
    if (width === 1440 || width === 320) await snapshot(state + '-' + width)
  }

  for (const width of widths) await checkWidth(width, 'feed')

  phase = theme + ' opening the comment thread'
  const post = page.locator('.feed .post').filter({ hasText: content }).first()
  await post.getByRole('button', { name: '查看评论', exact: true }).click()
  await page.locator('.thread-view').waitFor()
  await page.getByLabel('评论', { exact: true }).waitFor()
  assert.ok(await page.locator('.thread-view .comment-form').count())
  for (const width of widths) await checkWidth(width, 'thread')
  phase = theme + ' collapsing the navigation'
  const wiki = theme === 'Confluence'
  const dialog = page.locator('.thread-view')
  const navLabel = wiki ? '页面树' : '会话侧栏'
  const pane = dialog.locator(wiki ? '.wiki-reader' : '.modal-box')
  const original = (await pane.boundingBox()).width
  await dialog.getByRole('button', { name: '收起' + navLabel }).click()
  assert.ok((await pane.boundingBox()).width >= original + 299)
  await dialog.getByRole('button', { name: '展开' + navLabel }).click()
  assert.equal((await pane.boundingBox()).width, original)
  if (wiki) {
    phase = 'scrolling the wiki reader independently'
    const nav = dialog.locator('.wiki-panel-nav')
    await nav.getByRole('button', { name: '容量估算', exact: true }).click()
    assert.equal(await page.evaluate(() => document.activeElement.id), 'page-kv-sizing')
    assert.ok(await pane.evaluate((el) => el.scrollTop > 0))
    await pane.getByRole('button', { name: '页面评论', exact: true }).click()
    assert.ok(await dialog.locator('.conversation h3').evaluate((el) => document.activeElement === el))
  }
  if (theme === 'VS Code') {
    phase = theme + ' F8 boss key cover'
    await page.keyboard.press('F8')
    await page.getByRole('textbox', { name: '本地便签' }).waitFor()
    assert.ok(await page.locator('.vs-boss-cover').isVisible())
    await snapshot('boss-1440')
    await page.keyboard.press('F8')
    await page.getByRole('textbox', { name: '本地便签' }).waitFor({ state: 'hidden' })
  }
  assert.deepEqual(externalRequests, [], theme + ' made an external request')
  await context.close()
}

try {
  const seed = await browser.newContext()
  const profile = await request(seed, 'register', {
    ...credentials,
    inviteCode: creation,
    avatar: 2,
    communityName: '尺寸检查空间',
  })
  const postsPath = 'communities/' + profile.communities[0].id + '/posts'
  const created = await request(seed, postsPath, { content, category: '分享' })
  assert.ok(created)
  await request(seed, postsPath + '/' + created.post.id + '/comments', { content: '这条评论用于布局检查。' })
  await seed.close()

  for (const theme of ['Codex', 'Confluence', 'VS Code']) {
    phase = theme + ' feed and thread sizes'
    await measure(theme)
  }
  console.log(
    'PASS all themes at ' +
      widths.join(', ') +
      'px, sidebar toggles, controls, boss key, chapter focus and local assets',
  )
  if (snapshots) console.log('Local UI snapshots at', snapshots)
} catch (error) {
  const line = error.stack?.match(/appearance-browser\.mjs:(\d+)/)?.[1]
  throw new Error(
    'Appearance browser check failed during ' + phase + ' (' + error.name + ', line ' + line + ')',
  )
} finally {
  await browser.close()
  server.close()
}
