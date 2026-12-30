import { Button } from './controls'
import type { Category } from './model'

const sevMap: Record<Category, { tag: string; key: string }> = {
  吐槽: { tag: 'WARN', key: 'warn' },
  提问: { tag: 'FIXME', key: 'fixme' },
  分享: { tag: 'NOTE', key: 'note' },
  心事: { tag: 'DEBUG', key: 'debug' },
  日常: { tag: 'INFO', key: 'info' },
}

export function VscodeBadge({ category }: { category: Category }) {
  const info = sevMap[category]
  return (
    <span className="vs-sev" data-cat={info.key}>
      {info.tag}
    </span>
  )
}

export function VscodeFeedHeader({
  space,
  total,
  memberCount,
  onBoss,
}: {
  space: string
  total: number
  memberCount: number
  onBoss: () => void
}) {
  return (
    <>
      <div className="vs-editor-header">
        <div className="vs-tabs-bar" aria-hidden="true">
          <span className="vs-tab idle">
            <b className="vs-ts">TS</b> kv_router.ts
          </span>
          <span className="vs-tab active">
            <b className="vs-md">M↓</b> review-threads.md
            <i className="vs-dirty" />
          </span>
        </div>
        <div className="vs-cover-snippet" aria-hidden="true">
          <div>
            <span>01</span>
            <em className="vs-cmt">{'// Collapsible context · KV shard routing header · ' + space}</em>
          </div>
          <div>
            <span>02</span>
            <em className="vs-kw">export const</em> <em className="vs-type">POOL_NODES</em> ={' '}
            <em className="vs-num">{memberCount}</em>; <em className="vs-kw">const</em> threads ={' '}
            <em className="vs-num">{total}</em>;
          </div>
          <div>
            <span>03</span>
            <em className="vs-kw">function</em> <em className="vs-fn">dispatchThread</em>(id:{' '}
            <em className="vs-type">number</em>) {'{ '}
            <em className="vs-kw">return</em> <em className="vs-str">{'`review://${id}`'}</em>
            {' }'}
          </div>
        </div>
      </div>
      <div className="vs-statusbar" aria-hidden="true">
        <span>⎇ main* · UTF-8 · TypeScript</span>
        <Button className="vs-status-btn" onClick={onBoss}>
          F8: 切换源码
        </Button>
      </div>
    </>
  )
}

export function VscodeBossCover() {
  return (
    <div className="vs-boss-cover" aria-hidden="true">
      <div className="vs-tabs-bar">
        <span className="vs-tab active">
          <b className="vs-ts">TS</b> batchQueue.ts
        </span>
        <span className="vs-tab idle">
          <b className="vs-md">M↓</b> README.md
        </span>
      </div>
      <div className="vs-boss-code">
        {[
          ['1', '// @module scheduler/batchQueue — bounded concurrency flush', 'vs-cmt'],
          ['2', 'export interface QueueOptions { maxBatch: number; flushMs: number; }', ''],
          ['3', 'export class BatchQueue<T> {', 'vs-kw'],
          ['4', '  private buffer: T[] = [];', ''],
          ['5', '  enqueue(item: T): void {', 'vs-fn'],
          ['6', '    this.buffer.push(item);', ''],
          ['7', '    if (this.buffer.length >= this.opts.maxBatch) void this.flush();', ''],
          ['8', '  }', ''],
          ['9', '}', ''],
        ].map(([ln, text, cls]) => (
          <div key={ln} className="vs-boss-line">
            <span className="vs-boss-ln">{ln}</span>
            <span className={cls}>{text}</span>
          </div>
        ))}
      </div>
      <div className="vs-boss-terminal">
        <div className="vs-term-tabs">
          <span>PROBLEMS 0</span>
          <span className="active">TERMINAL</span>
          <span>OUTPUT</span>
        </div>
        <div>
          <span className="ok">$</span> npm run build &amp;&amp; npm test
        </div>
        <div className="muted">vite v8 built client bundle · 142 modules transformed</div>
        <div className="ok">✓ tests/batchQueue.test.ts (14 tests) 28ms</div>
        <div className="ok">✓ tests/routing.test.ts (9 tests) 19ms</div>
      </div>
    </div>
  )
}
