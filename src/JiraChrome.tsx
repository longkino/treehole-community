import { Button } from './controls'
import { ThemeMark } from './Appearance'
import type { Category } from './model'

type JiraCatMeta = {
  type: 'bug' | 'task' | 'story' | 'epic' | 'subtask'
  typeLabel: string
  status: string
  statusKey: 'todo' | 'progress' | 'review' | 'done'
  priority: 'high' | 'medium' | 'low'
}

const jiraCatMap: Record<Category, JiraCatMeta> = {
  吐槽: { type: 'bug', typeLabel: 'Bug', status: 'IN PROGRESS', statusKey: 'progress', priority: 'high' },
  提问: { type: 'task', typeLabel: 'Task', status: 'TO DO', statusKey: 'todo', priority: 'medium' },
  分享: { type: 'story', typeLabel: 'Story', status: 'DONE', statusKey: 'done', priority: 'low' },
  心事: { type: 'epic', typeLabel: 'Epic', status: 'IN REVIEW', statusKey: 'review', priority: 'medium' },
  日常: { type: 'subtask', typeLabel: 'Sub-task', status: 'TO DO', statusKey: 'todo', priority: 'low' },
}

function IssueTypeIcon({ type }: { type: JiraCatMeta['type'] }) {
  if (type === 'bug')
    return (
      <svg className="jr-ico" viewBox="0 0 16 16" aria-hidden="true">
        <rect width="16" height="16" rx="3" fill="#e5493a" />
        <circle cx="8" cy="8" r="3.4" fill="#ffffff" />
      </svg>
    )
  if (type === 'task')
    return (
      <svg className="jr-ico" viewBox="0 0 16 16" aria-hidden="true">
        <rect width="16" height="16" rx="3" fill="#4bade8" />
        <path
          d="M4.2 8.2 6.8 10.8 11.8 5.2"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  if (type === 'story')
    return (
      <svg className="jr-ico" viewBox="0 0 16 16" aria-hidden="true">
        <rect width="16" height="16" rx="3" fill="#63ba3c" />
        <path d="M5 4h6v8.5L8 10.4 5 12.5V4Z" fill="#ffffff" />
      </svg>
    )
  if (type === 'epic')
    return (
      <svg className="jr-ico" viewBox="0 0 16 16" aria-hidden="true">
        <rect width="16" height="16" rx="3" fill="#904ee2" />
        <path d="M9 3 4.6 8.8H8L7 13l4.4-5.8H8L9 3Z" fill="#ffffff" />
      </svg>
    )
  return (
    <svg className="jr-ico" viewBox="0 0 16 16" aria-hidden="true">
      <rect width="16" height="16" rx="3" fill="#00a3bf" />
      <rect x="4" y="4" width="3.5" height="3.5" rx="0.8" fill="#ffffff" />
      <rect x="8.5" y="8.5" width="3.5" height="3.5" rx="0.8" fill="#ffffff" />
      <path d="M5.75 7.5v2.75H8.5" fill="none" stroke="#ffffff" strokeWidth="1.3" />
    </svg>
  )
}

function PriorityIcon({ priority }: { priority: JiraCatMeta['priority'] }) {
  if (priority === 'high')
    return (
      <svg className="jr-prio" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M4 10.2 8 6l4 4.2"
          fill="none"
          stroke="#e5493a"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  if (priority === 'medium')
    return (
      <svg className="jr-prio" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 6.3h9M3.5 9.7h9" stroke="#e97f33" strokeWidth="2" strokeLinecap="round" />
      </svg>
    )
  return (
    <svg className="jr-prio" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4 6 8 10.2 12 6"
        fill="none"
        stroke="#0c66e4"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function JiraTopNav({ onWrite, showCreate }: { onWrite?: () => void; showCreate?: boolean }) {
  return (
    <div className="jr-topnav">
      <span className="jr-appswitcher" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="16" height="16">
          {[3, 8, 13].flatMap((y) => [3, 8, 13].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" />))}
        </svg>
      </span>
      <span className="jr-brand">
        <ThemeMark theme="jira" size={20} />
        <strong>Jira</strong>
      </span>
      <div className="jr-nav-links" aria-hidden="true">
        <span>Your work</span>
        <span className="active">Projects</span>
        <span>Filters</span>
        <span>Apps</span>
      </div>
      {showCreate && onWrite && (
        <Button className="button primary jr-create-btn" aria-label="写树洞" onClick={onWrite}>
          Create
        </Button>
      )}
    </div>
  )
}

export function JiraIssueBadge({ category, id }: { category: Category; id?: number }) {
  const info = jiraCatMap[category]
  const issueKey = `CORE-${1000 + (typeof id === 'number' ? id : 42)}`
  return (
    <span className="jr-meta-inline">
      <IssueTypeIcon type={info.type} />
      <span className="jr-key">{issueKey}</span>
      <PriorityIcon priority={info.priority} />
      <span className={'jr-lozenge jr-loz-' + info.statusKey}>{info.status}</span>
    </span>
  )
}

export function JiraFeedHeader({
  space,
  total,
  onBoss,
  onWrite,
  showCreate,
}: {
  space: string
  total: number
  onBoss: () => void
  onWrite?: () => void
  showCreate?: boolean
}) {
  return (
    <div className="jr-feed-header">
      <div className="jr-breadcrumb" aria-hidden="true">
        <span>Projects</span>
        <span>/</span>
        <span>Core Platform</span>
        <span>/</span>
        <bdi className="jr-space-crumb">{space}</bdi>
      </div>
      <div className="jr-head-row">
        <div className="jr-head-title">
          <h1>Issues</h1>
          <span className="jr-sprint-pill" aria-hidden="true">
            Sprint 42 · Active
          </span>
        </div>
        <div className="jr-head-actions">
          <Button className="jr-btn-sec" onClick={onBoss}>
            Board · F8
          </Button>
          {showCreate && onWrite && (
            <Button
              className="button primary jr-create-btn jr-create-mobile"
              aria-label="写树洞"
              onClick={onWrite}
            >
              Create
            </Button>
          )}
        </div>
      </div>
      <div className="jr-jql-bar" aria-hidden="true">
        <span className="jr-jql-chip">
          <b>JQL</b> project = CORE AND status != Done
        </span>
        <span className="jr-jql-count">{total} issues</span>
      </div>
    </div>
  )
}

const columns = [
  {
    name: 'TO DO',
    count: 2,
    items: [
      {
        key: 'CORE-8812',
        title: 'Add retry jitter to idempotent order webhooks',
        type: 'task' as const,
        priority: 'medium' as const,
        epic: 'CHECKOUT V2',
        epicCls: 'blue',
        pts: 3,
      },
      {
        key: 'CORE-8815',
        title: 'Validate coupon stack cap for flash sale tiers',
        type: 'bug' as const,
        priority: 'high' as const,
        epic: 'PROMO ENGINE',
        epicCls: 'purple',
        pts: 5,
      },
    ],
  },
  {
    name: 'IN PROGRESS',
    count: 2,
    items: [
      {
        key: 'CORE-8819',
        title: 'Optimize shard lookup cache hit rate under load',
        type: 'story' as const,
        priority: 'high' as const,
        epic: 'PLATFORM OPS',
        epicCls: 'green',
        pts: 8,
      },
      {
        key: 'CORE-8821',
        title: 'Expose circuit breaker metrics on /healthz',
        type: 'subtask' as const,
        priority: 'medium' as const,
        epic: 'PLATFORM OPS',
        epicCls: 'green',
        pts: 2,
      },
    ],
  },
  {
    name: 'DONE',
    count: 1,
    items: [
      {
        key: 'CORE-8824',
        title: 'Migrate session cleanup cron to batched delete',
        type: 'task' as const,
        priority: 'low' as const,
        epic: 'CHECKOUT V2',
        epicCls: 'blue',
        pts: 3,
      },
    ],
  },
]

export function JiraBossCover() {
  return (
    <div className="jr-boss-cover" aria-hidden="true">
      <div className="jr-boss-head">
        <div>
          <div className="jr-boss-crumb">Core Platform / Active sprints</div>
          <h2>Sprint 42 · Checkout &amp; Promo</h2>
        </div>
        <div className="jr-boss-pills">
          <span className="jr-lozenge jr-loz-progress">4 days remaining</span>
          <span className="jr-lozenge jr-loz-todo">21 / 34 pts done</span>
        </div>
      </div>
      <div className="jr-burndown-card">
        <div className="jr-bd-title">
          <strong>Sprint Burndown</strong>
          <span>
            <i className="jr-dot-guide" /> Guideline
            <i className="jr-dot-actual" /> Remaining
          </span>
        </div>
        <svg viewBox="0 0 600 110" className="jr-bd-svg" role="img" aria-label="Sprint burndown chart">
          <line x1="28" y1="15" x2="585" y2="15" stroke="#ebecf0" strokeWidth="1" />
          <line x1="28" y1="55" x2="585" y2="55" stroke="#ebecf0" strokeWidth="1" />
          <line x1="28" y1="95" x2="585" y2="95" stroke="#dfe1e6" strokeWidth="1" />
          <text x="6" y="19" fontSize="9" fill="#626f86">
            34
          </text>
          <text x="6" y="59" fontSize="9" fill="#626f86">
            17
          </text>
          <text x="12" y="98" fontSize="9" fill="#626f86">
            0
          </text>
          <line x1="28" y1="15" x2="585" y2="95" stroke="#8590a2" strokeWidth="1.5" strokeDasharray="5 4" />
          <polyline
            fill="none"
            stroke="#e5493a"
            strokeWidth="2.4"
            strokeLinejoin="round"
            points="28,15 110,18 190,34 275,38 355,54 435,64"
          />
          <circle cx="435" cy="64" r="3.5" fill="#e5493a" />
        </svg>
      </div>
      <div className="jr-board">
        {columns.map((col) => (
          <div key={col.name} className="jr-col">
            <div className="jr-col-head">
              <span>{col.name}</span>
              <b>{col.count}</b>
            </div>
            {col.items.map((item) => (
              <div key={item.key} className="jr-card">
                <div className="jr-card-title">{item.title}</div>
                <span className={'jr-epic jr-epic-' + item.epicCls}>{item.epic}</span>
                <div className="jr-card-foot">
                  <IssueTypeIcon type={item.type} />
                  <span className="jr-key">{item.key}</span>
                  <PriorityIcon priority={item.priority} />
                  <span className="jr-pts">{item.pts}</span>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
