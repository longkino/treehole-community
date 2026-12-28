// Local-only continuous QA. Each round uses an isolated snapshot so a new build
// or a source edit in the workspace cannot swap chunks between page loads.
import { mkdtempDisposableSync, cpSync, readdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const root = fileURLToPath(new URL('../', import.meta.url))
const flags = process.argv.slice(2)
if (flags.some((f) => f !== '--once')) throw new Error('Usage: node scripts/iterate.mjs [--once]')
const env = Object.fromEntries(
  ['LANG', 'HOME', 'PATH', 'TMPDIR', 'PLAYWRIGHT_BROWSERS_PATH', 'XDG_RUNTIME_DIR'].flatMap((key) =>
    process.env[key] ? [[key, process.env[key]]] : [],
  ),
)
const active = new Set()
let stopping = false
function signalChild(child, signal) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  try {
    if (process.platform === 'win32') child.kill(signal)
    else process.kill(-child.pid, signal)
  } catch (e) {
    if (e.code !== 'ESRCH') throw e
  }
}
function terminate(child) {
  if (child.escalation) return
  signalChild(child, 'SIGTERM')
  child.escalation = setTimeout(() => signalChild(child, 'SIGKILL'), 5000)
  child.escalation.unref()
}
async function finishTasks(tasks, failures) {
  for (const task of await Promise.allSettled(tasks)) {
    if (task.status === 'rejected') {
      console.error('Test process error:', task.reason?.code ?? task.reason?.name)
      failures.push('process')
    }
  }
}
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    stopping = true
    for (const child of active) terminate(child)
  })
function log(...args) {
  console.log(new Date().toISOString(), ...args)
}
async function round(n) {
  const work = mkdtempDisposableSync(join(tmpdir(), 'treehole-round-'))
  const cwd = work.path
  const failures = []
  const started = Date.now()
  log('ROUND', n, 'START')
  async function run(name, args, options = {}) {
    if (stopping) return false
    const start = Date.now()
    const child = spawn(process.execPath, args, {
      cwd,
      detached: process.platform !== 'win32',
      env: { ...env, ...options },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    active.add(child)
    let timedOut = false
    const expire = () => {
      timedOut = true
      terminate(child)
    }
    // A complete race can take several minutes. Detect stalled turns earlier.
    const suite = name === 'game-browser' || name === 'friends-browser'
    const timeout = setTimeout(expire, suite ? 600000 : 300000)
    const progress = suite ? setTimeout(expire, 180000) : undefined
    let tail = ''
    let backgroundError = false
    const collect = (chunk) => {
      if (progress && /(?:^|\n)✓ /.test(String(chunk))) progress.refresh()
      tail = (tail + chunk).slice(-12000)
      if (/Could not persist score|Local server error|Unhandled API error/.test(tail)) backgroundError = true
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    try {
      const [exit, signal] = await once(child, 'close')
      if (stopping) return false
      const passed = exit === 0 && !timedOut && !backgroundError
      log(
        'ROUND',
        n,
        name,
        passed ? 'PASS' : 'FAIL',
        Date.now() - start,
        'ms',
        timedOut ? 'timeout' : backgroundError ? 'backend error' : signal || '',
      )
      if (!passed) {
        failures.push(name)
        console.error(tail.replace(/[\w-]{32,}/g, '[redacted]').slice(-2400))
      } else {
        const metric = tail
          .split('\n')
          .filter((s) => /PASS party|points|score|6\/6|tests \d+|^PASS .*rotation/.test(s))
        if (metric.length) console.log(metric.slice(-5).join('\n'))
      }
      return passed
    } finally {
      clearTimeout(timeout)
      clearTimeout(progress)
      clearTimeout(child.escalation)
      active.delete(child)
    }
  }
  try {
    for (const p of [
      'src',
      'index.html',
      'vite.config.ts',
      'tsconfig.json',
      'package.json',
      'wrangler.jsonc',
      'migrations',
      'tests',
      'public',
      'server',
      'scripts/check-dist.mjs',
      'scripts/check-controls.mjs',
    ])
      cpSync(join(root, p), join(cwd, p), { recursive: true })
    symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'junction')
    const test = (f) => run(f, ['tests/' + f + '.mjs'])
    const unitFiles = readdirSync(join(cwd, 'tests'))
      .filter((s) => s.endsWith('.test.mjs'))
      .map((s) => 'tests/' + s)
    const runBrowser = async () => {
      if (!(await run('vite', ['node_modules/vite/bin/vite.js', 'build']))) return
      if (!(await run('assets', ['scripts/check-dist.mjs']))) return
      // Stagger the timing-sensitive six-player and full-round runs.
      const lanes = [
        [
          'reconnect-browser',
          'game-browser',
          'cross-community',
          'entry-recovery-budget',
          'inbox-tabs',
          'invite-edge',
          'lobby-last-score',
          'hot-feed-browser',
          'enrollment-retry',
        ],
        [
          'friends-browser',
          'form-feedback',
          'logout-overlap',
          'thread-browser',
          n % 2 ? 'thread-budget' : 'toast-feedback',
          'submit-cooldown',
          n % 2 ? 'polling-browser' : 'accessibility-use',
          n % 2 ? 'daily-use' : 'browser',
          'invite-dialog',
          'polling-drafts',
        ],
        [
          'lobby-browser',
          'lobby-budget',
          'lobby-refresh',
          'lobby-resume',
          'room-roster',
          'hidden-live',
          'live-room-focus',
          'controls-zoom',
          'notification-guard',
          n % 2 ? 'recovery-browser' : 'parallel-browser',
        ],
        [
          'room-picker-browser',
          'session-retry',
          'room-link-requests',
          'search-input',
          'tab-session',
          'feed-revision',
          'invite-resume',
          'removed-thread',
          'thread-recovery',
          'category-wake',
          'mobile-writing',
        ],
        [
          'feed-pages-retry',
          'delete-feedback',
          'text-transfer',
          'control-focus',
          'draft-focus',
          'tab-draft-paths',
          'readability',
          'entry-fit',
          'entry-throttle',
          'menu-zoom',
          'copy-links',
          'reaction-races',
          'notice-reader',
        ],
      ]
      await finishTasks(
        lanes.map(async (lane) => {
          for (const f of lane) {
            if (stopping) return
            if (f === 'thread-browser')
              await run(f, ['tests/thread-browser.mjs'], { THREAD_WIDTH: n % 2 ? '320' : '1100' })
            else if (f === 'search-input' && n % 2 === 0) await run(f, ['tests/search-input.mjs', '--desktop'])
            else if (f === 'readability' && n % 2 === 0) await run(f, ['tests/readability.mjs', '--desktop'])
            else if (f === 'polling-drafts')
              await run(f, ['tests/polling-drafts.mjs'], n % 4 === 1 ? { NO_UUID: '1' } : {})
            else if (f === 'enrollment-retry')
              await run(f, ['tests/enrollment-retry.mjs'], n % 4 === 3 ? { ENROLLMENT_TIMEOUT: '1' } : {})
            else if (f === 'accessibility-use')
              await run(f, ['tests/accessibility-use.mjs'], { STRICT_ACCESSIBILITY: '1' })
            else await test(f)
          }
        }),
        failures,
      )
    }
    await finishTasks(
      [
        run('types', ['node_modules/typescript/bin/tsc', '--noEmit']),
        run('logic', ['--experimental-strip-types', '--test', '--test-concurrency=14', ...unitFiles]),
        test('parallel-rooms'),
        runBrowser(),
      ],
      failures,
    )
    if (!stopping)
      log('ROUND', n, 'END', Date.now() - started, 'ms', failures.length ? failures.join(',') : 'PASS')
    return failures.length === 0
  } finally {
    work.remove()
  }
}
for (let n = 1; !stopping; n++) {
  const passed = await round(n).catch((error) => {
    console.error(new Date().toISOString(), 'ROUND', n, 'FAIL', error.code ?? error.name)
    return false
  })
  if (flags.includes('--once')) {
    if (!passed) process.exitCode = 1
    break
  }
}
