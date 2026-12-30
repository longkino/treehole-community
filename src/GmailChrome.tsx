import { FileText, Square, RotateCw, Paperclip, SquarePen, Users, Inbox, Tag } from 'lucide-react'
import { Button } from './controls'
import { ThemeMark } from './Appearance'
import type { Category } from './model'

const labelMap: Record<Category, { name: string; bg: string; fg: string; important?: boolean }> = {
  吐槽: { name: 'Urgent', bg: '#fce8e6', fg: '#c5221f', important: true },
  提问: { name: 'Q&A', bg: '#e8f0fe', fg: '#1967d2' },
  分享: { name: 'Tips', bg: '#e6f4ea', fg: '#137333' },
  心事: { name: 'Retro', bg: '#f3e8fd', fg: '#7627bb' },
  日常: { name: 'Daily', bg: '#f1f3f4', fg: '#444746' },
}

export function GmailBadge({ category }: { category: Category }) {
  const info = labelMap[category]
  return (
    <span className="gm-badge-wrap">
      {info.important && (
        <svg className="gm-important" viewBox="0 0 20 14" aria-hidden="true">
          <path d="M1 1h12l6 6-6 6H1l3.5-6z" fill="#fbbc04" />
        </svg>
      )}
      <span className="gm-chip" style={{ background: info.bg, color: info.fg }}>
        {info.name}
      </span>
    </span>
  )
}

export function GmailTopBrand() {
  return (
    <span className="gm-brand">
      <ThemeMark theme="gmail" size={24} />
      <strong>Gmail</strong>
    </span>
  )
}

export function GmailStatusPill() {
  return (
    <span className="gm-status-pill" aria-hidden="true">
      <i className="gm-status-dot" />
      <span>Active</span>
    </span>
  )
}

export function GmailFeedHeader({
  total,
  onBoss,
  onWrite,
  showCreate,
}: {
  total: number
  onBoss: () => void
  onWrite?: () => void
  showCreate?: boolean
}) {
  return (
    <div className="gm-feed-header">
      <div className="gm-toolbar">
        <div className="gm-toolbar-left" aria-hidden="true">
          <span className="gm-tool-ico">
            <Square size={15} />
          </span>
          <span className="gm-tool-ico">
            <RotateCw size={14} />
          </span>
        </div>
        <div className="gm-toolbar-right">
          <span className="gm-range" aria-hidden="true">
            {total ? `1–${total} of ${total}` : '0 messages'}
          </span>
          <Button className="gm-btn-subtle" onClick={onBoss}>
            Weekly Sync · F8
          </Button>
          {showCreate && onWrite && (
            <Button className="gm-compose-mobile" aria-label="写树洞" onClick={onWrite}>
              <SquarePen size={14} />
              Compose
            </Button>
          )}
        </div>
      </div>
      <div className="gm-tabs" aria-hidden="true">
        <div className="gm-tab active">
          <Inbox size={15} />
          <span>Primary</span>
        </div>
        <div className="gm-tab">
          <Tag size={15} />
          <span>Updates</span>
          <b className="gm-new-pill">2 new</b>
        </div>
        <div className="gm-tab">
          <Users size={15} />
          <span>Forums</span>
        </div>
      </div>
    </div>
  )
}

export function GmailCompanionRail() {
  return (
    <aside className="gm-companion" aria-hidden="true">
      <span className="gm-comp-ico">
        <svg viewBox="0 0 24 24" width="20" height="20">
          <rect x="3" y="4" width="18" height="17" rx="3" fill="#ffffff" stroke="#4285f4" strokeWidth="2" />
          <path d="M3 9h18" stroke="#4285f4" strokeWidth="2" />
          <text x="12" y="18" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#1a73e8">
            31
          </text>
        </svg>
      </span>
      <span className="gm-comp-ico">
        <svg viewBox="0 0 24 24" width="20" height="20">
          <circle cx="12" cy="10" r="6" fill="#fbbc04" />
          <rect x="9" y="16" width="6" height="4" rx="1" fill="#f29900" />
        </svg>
      </span>
      <span className="gm-comp-ico">
        <svg viewBox="0 0 24 24" width="20" height="20">
          <circle cx="12" cy="12" r="8" fill="#4285f4" />
          <path
            d="m8.2 12.2 2.5 2.5 5.2-5.4"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="gm-comp-ico">
        <svg viewBox="0 0 24 24" width="20" height="20">
          <circle cx="12" cy="8.5" r="3.6" fill="#1a73e8" />
          <path d="M5.5 19c0-3.3 2.9-5.5 6.5-5.5s6.5 2.2 6.5 5.5" fill="#1a73e8" />
        </svg>
      </span>
      <span className="gm-comp-divider" />
      <span className="gm-comp-ico gm-comp-plus">+</span>
    </aside>
  )
}

export function GmailBossCover() {
  return (
    <div className="gm-boss-cover" aria-hidden="true">
      <div className="gm-mail-subject">
        <h2>[Weekly Sync] Q4 Checkout &amp; Promo Release Checklist (APAC)</h2>
        <span className="gm-inbox-tag">Inbox</span>
      </div>
      <div className="gm-mail-sender">
        <span className="gm-sender-avatar">R</span>
        <div className="gm-sender-meta">
          <div>
            <strong>Release Ops</strong>{' '}
            <span className="gm-sender-addr">&lt;release-ops@workspace.internal&gt;</span>
          </div>
          <div className="gm-sender-to">to me, engineering-team@workspace.internal</div>
        </div>
        <span className="gm-sender-time">10:15 AM (2 hours ago)</span>
      </div>
      <div className="gm-mail-body">
        <p>
          Hi team — please review the final readiness items below before Thursday&apos;s Q4 rollout window
          (APAC). 请各位负责人确认灰度和回滚预案状态。
        </p>
        <table className="gm-action-table">
          <thead>
            <tr>
              <th>Owner</th>
              <th>Item</th>
              <th>ETA</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Gateway</td>
              <td>Verify shard routing fallback under 2x traffic</td>
              <td>Wed 16:00</td>
              <td>
                <span className="gm-status-ok">Ready</span>
              </td>
            </tr>
            <tr>
              <td>Checkout</td>
              <td>Confirm idempotent webhook retry backoff config</td>
              <td>Wed 18:00</td>
              <td>
                <span className="gm-status-pend">In Review</span>
              </td>
            </tr>
            <tr>
              <td>QA Ops</td>
              <td>Run APAC smoke suite on staging cluster</td>
              <td>Thu 09:00</td>
              <td>
                <span className="gm-status-ok">Scheduled</span>
              </td>
            </tr>
          </tbody>
        </table>
        <div className="gm-attachment">
          <FileText size={18} className="gm-att-ico" />
          <div>
            <strong>Q4_Release_Checklist_v2.4.pdf</strong>
            <small>248 KB · PDF Document</small>
          </div>
          <Paperclip size={15} className="gm-att-clip" />
        </div>
      </div>
    </div>
  )
}
