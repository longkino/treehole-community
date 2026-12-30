import { GitBranch, CheckCircle2, Play, SquarePen } from 'lucide-react'
import { Button } from './controls'
import type { Category } from './model'

const labelMap: Record<Category, { value: string; color: string; border: string }> = {
  吐槽: { value: 'rant', color: '#dd2b0e', border: '#dd2b0e' },
  提问: { value: 'question', color: '#1f75cb', border: '#1f75cb' },
  分享: { value: 'share', color: '#108548', border: '#108548' },
  心事: { value: 'retro', color: '#7b58cf', border: '#7b58cf' },
  日常: { value: 'daily', color: '#525252', border: '#66656d' },
}

export function GitlabBadge({ category }: { category: Category }) {
  const info = labelMap[category]
  return (
    <span className="gl-scoped" style={{ borderColor: info.border }}>
      <span className="gl-scoped-k" style={{ background: info.color }}>
        type
      </span>
      <span className="gl-scoped-v">{info.value}</span>
    </span>
  )
}

export function GitlabFeedHeader({
  space,
  total,
  onWrite,
  onBoss,
}: {
  space: string
  total: number
  onWrite: () => void
  onBoss: () => void
}) {
  return (
    <div className="gl-feed-header">
      <div className="gl-breadcrumb" aria-hidden="true">
        <span>platform</span>
        <span className="gl-sep">/</span>
        <bdi className="gl-space-name">{space}</bdi>
        <span className="gl-sep">/</span>
        <strong>Issues</strong>
      </div>
      <div className="gl-title-row">
        <h1>Issues</h1>
        <div className="gl-title-actions">
          <Button className="gl-btn-sec" onClick={onBoss}>
            <Play size={13} />
            <span>Pipeline · F8</span>
          </Button>
          <Button className="button primary gl-btn-primary" aria-label="写树洞" onClick={onWrite}>
            <SquarePen size={14} />
            <span>New issue</span>
          </Button>
        </div>
      </div>
      <div className="gl-tabs" aria-hidden="true">
        <span className="gl-tab active">
          Open <b>{total}</b>
        </span>
        <span className="gl-tab">
          Closed <b>128</b>
        </span>
        <span className="gl-tab">All</span>
      </div>
      <div className="gl-token-bar" aria-hidden="true">
        <span className="gl-token">
          <em>state</em>
          <b>=</b>
          <strong>opened</strong>
        </span>
        <span className="gl-token-hint">Search or filter results…</span>
      </div>
    </div>
  )
}

const stages = [
  { name: 'lint', job: 'eslint:check', duration: '00:18' },
  { name: 'build', job: 'vite:client', duration: '00:42' },
  { name: 'test', job: 'node:unit', duration: '01:06' },
  { name: 'e2e', job: 'playwright:smoke', duration: '01:24' },
]

export function GitlabBossCover() {
  return (
    <div className="gl-boss-cover" aria-hidden="true">
      <div className="gl-pipe-head">
        <div className="gl-pipe-status">
          <span className="gl-badge-passed">
            <CheckCircle2 size={14} />
            passed
          </span>
          <strong>Pipeline #48921</strong>
          <span className="gl-pipe-ref">
            <GitBranch size={13} />
            main
          </span>
        </div>
        <span className="gl-pipe-meta">triggered 6m ago · commit 9c4e21a · 3m 30s</span>
      </div>
      <div className="gl-stages">
        {stages.map((stage, i) => (
          <div key={stage.name} className="gl-stage-wrap">
            {i > 0 && <span className="gl-stage-line" />}
            <div className="gl-stage-card">
              <div className="gl-stage-name">{stage.name}</div>
              <div className="gl-job-pill">
                <CheckCircle2 size={14} className="gl-job-ok" />
                <span className="gl-job-name">{stage.job}</span>
                <span className="gl-job-time">{stage.duration}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="gl-runner-log">
        <div className="gl-log-head">
          <span>Job #918422 · node:unit</span>
          <span className="gl-log-badge">passed</span>
        </div>
        <div className="gl-log-body">
          <div>
            <span className="gl-ln">1</span>
            <span className="gl-log-dim">Running with gitlab-runner 17.6.0 (docker-executor)</span>
          </div>
          <div>
            <span className="gl-ln">2</span>
            <span className="gl-log-info">$ npm ci --prefer-offline &amp;&amp; npm run build</span>
          </div>
          <div>
            <span className="gl-ln">3</span>
            <span>dist/assets/index.js 184.2 kB │ gzip: 58.6 kB</span>
          </div>
          <div>
            <span className="gl-ln">4</span>
            <span className="gl-log-info">$ npm test</span>
          </div>
          <div>
            <span className="gl-ln">5</span>
            <span className="gl-log-ok">✓ 197 tests passed (0 failed) in 12.4s</span>
          </div>
          <div>
            <span className="gl-ln">6</span>
            <span className="gl-log-ok">Job succeeded</span>
          </div>
        </div>
      </div>
    </div>
  )
}
