import { useState, type ReactNode } from 'react'
import {
  ArrowUp,
  BookOpen,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  Clock3,
  Cpu,
  FileText,
  LayoutGrid,
  Heading,
  Layers,
  MessageSquareText,
  MessagesSquare,
  Plus,
  Search,
  Share2,
  ShieldCheck,
  SquarePen,
  Table2,
  PanelLeft,
  PanelLeftClose,
} from 'lucide-react'
import { Button, Label, TextField } from './controls'
import { Initials, ThemeMark } from './Appearance'
import { TechnicalNote, noteTitle } from './TechnicalNote'
import { Menu } from './ui'
import type { Community, Post } from './model'

const outline = [
  ['kv-layout', '缓存形状', Layers],
  ['kv-sizing', '容量估算', Table2],
  ['kv-planning', '部署规划', FileText],
] as const
export function jumpTo(id: string) {
  const node = document.getElementById(id)
  node?.scrollIntoView({ block: 'start', behavior: 'instant' })
  node?.focus({ preventScroll: true })
}
export function WikiBrand() {
  return (
    <div className="wiki-brand">
      <ThemeMark wiki size={24} />
      <span>Confluence</span>
    </div>
  )
}
export function WikiOutline({
  prefix = '',
  create,
  disabled = false,
}: {
  prefix?: string
  create: () => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(true)
  const [filter, setFilter] = useState('')
  const matches = (s: string) => s.toLowerCase().includes(filter.trim().toLowerCase())
  const items = outline.filter(([, name]) => matches(name))
  return (
    <div className="wiki-outline">
      <div className="wiki-content-title">
        <Button className="rail-link wiki-section-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <FileText size={16} />
          内容{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </Button>
        <Button className="tool" aria-label="添加内容" onClick={create} disabled={disabled}>
          <Plus size={17} />
        </Button>
      </div>
      {open && (
        <>
          <Label className="wiki-filter">
            <Search size={15} />
            <TextField
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              autoComplete="off"
              aria-label="按标题搜索"
              placeholder="按标题搜索"
            />
          </Label>
          {(matches(noteTitle) || items.length > 0) && (
            <Button className="rail-link active" onClick={() => jumpTo(prefix + 'kv-title')}>
              <ChevronDown size={14} />
              <Cpu size={16} />
              <span className="truncate">KV Cache 显存估算</span>
            </Button>
          )}
          {items.map(([id, name, Icon]) => (
            <Button key={id} className="rail-link wiki-child" onClick={() => jumpTo(prefix + id)}>
              <Icon size={15} />
              {name}
            </Button>
          ))}
          {!matches(noteTitle) && !items.length && <p className="hint">未找到标题</p>}
        </>
      )}
    </div>
  )
}

type DocumentProps = {
  space: string
  comments: number
  prefix?: string
  discuss: () => void
  share?: () => void
  create?: () => void
}
export function WikiDocument({ space, comments, prefix = '', discuss, share, create }: DocumentProps) {
  return (
    <>
      <div className="wiki-location">
        <Button className="wiki-parent" onClick={() => jumpTo(prefix + 'kv-title')}>
          <span className="truncate">{space}</span>
        </Button>
        <span>/</span>
        <span className="truncate">推理服务</span>
        <div className="wiki-page-tools">
          {create && (
            <Button className="tool" aria-label="添加页面评论" data-hint="添加页面评论" onClick={create}>
              <SquarePen size={16} />
            </Button>
          )}
          <Button className="tool" aria-label="页面评论" data-hint="页面评论" onClick={discuss}>
            <MessageSquareText size={17} />
          </Button>
          <Menu name="页面目录" align="right" label={<Heading size={17} />}>
            {outline.map(([id, name, Icon]) => (
              <Button key={id} onClick={() => jumpTo(prefix + id)}>
                <Icon size={16} />
                {name}
              </Button>
            ))}
          </Menu>
          {share && (
            <Button className="button wiki-share" aria-label="分享空间" onClick={share}>
              <Share2 size={15} />
              分享
            </Button>
          )}
        </div>
      </div>
      <div className="wiki-paper">
        <h1 id={prefix + 'kv-title'} tabIndex={-1}>
          <span className="wiki-paper-icon">
            <Cpu size={24} />
          </span>
          {noteTitle}
        </h1>
        <div className="wiki-byline">
          <span>
            <Initials index={5} name="研" size={19} />
            工程笔记
          </span>
          <span>
            <ShieldCheck size={15} />
            内部
          </span>
          <span>
            <BookOpen size={15} />2 分钟
          </span>
          <Button onClick={discuss}>
            <MessagesSquare size={15} />
            {comments} 条{prefix ? '回复' : '评论'}
          </Button>
        </div>
        <TechnicalNote prefix={prefix} />
      </div>
    </>
  )
}

export function WikiDock({ comments, discuss }: { comments: number; discuss: () => void }) {
  return (
    <div className="wiki-dock">
      <Button className="tool" aria-label="跳到页面评论" onClick={discuss} data-hint="页面评论">
        <MessageSquareText size={18} />
        {comments > 0 && <i />}
      </Button>
      <Button
        className="tool"
        aria-label="查看容量估算"
        onClick={() => jumpTo('kv-sizing')}
        data-hint="容量估算"
      >
        <ChartNoAxesColumn size={17} />
      </Button>
      <Button
        className="tool"
        aria-label="返回文档开头"
        onClick={() => jumpTo('kv-title')}
        data-hint="返回文档开头"
      >
        <ArrowUp size={17} />
      </Button>
    </div>
  )
}

// A narrow thread keeps the document visible while the page comments are open.
// Search stays inside the active dialog so it never changes the feed behind it.
export function WikiReader({
  space,
  post,
  avatar,
  community,
  create,
  disabled,
  back,
  children,
}: {
  space: string
  post: Post
  avatar: number
  community: Community
  create: () => void
  disabled: boolean
  back: () => void
  children: (query: string) => ReactNode
}) {
  const [query, setQuery] = useState('')
  const [collapsed, collapse] = useState(false)
  return (
    <>
      <div className="wiki-panel-bar">
        <Button
          className="tool"
          aria-label={collapsed ? '展开页面树' : '收起页面树'}
          onClick={() => collapse(!collapsed)}
        >
          {collapsed ? <PanelLeft size={16} /> : <PanelLeftClose size={16} />}
        </Button>
        <Button className="tool" aria-label="返回空间" onClick={back}>
          <LayoutGrid size={16} />
        </Button>
        <WikiBrand />
        <Label className="wiki-filter">
          <Search size={16} />
          <TextField
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              collapse(false)
            }}
            placeholder="搜索"
            aria-label="在已加载内容中搜索"
            autoComplete="off"
          />
        </Label>
        <Button
          className="button primary wiki-create"
          aria-label="创建页面"
          disabled={disabled}
          onClick={create}
        >
          <Plus size={17} />
          创建
        </Button>
        <Initials index={avatar} name={community.nickname} size={26} />
      </div>
      <aside className="thread-nav wiki-panel-nav" hidden={collapsed}>
        <Button className="rail-link" onClick={back}>
          <CircleUserRound size={17} />
          为你推荐
        </Button>
        <Button className="rail-link" onClick={() => jumpTo('page-discussions')}>
          <Clock3 size={17} />
          最近评论
          <ChevronRight size={15} />
        </Button>
        <Button className="rail-link" onClick={() => jumpTo('page-kv-title')}>
          <BookOpen size={17} />
          当前页面
        </Button>
        <div className="wiki-panel-space">
          <span className="space-sigil">
            <Layers size={16} />
          </span>
          <span className="truncate">{space}</span>
        </div>
        {!query && <WikiOutline prefix="page-" create={create} disabled={disabled} />}
        <div id="page-discussions" tabIndex={-1} className="rail-caption">
          页面评论
        </div>
        {children(query)}
      </aside>
      <div className="wiki-reader">
        <WikiDocument
          prefix="page-"
          space={space}
          comments={post.commentCount}
          discuss={() => jumpTo('thread-comments')}
          create={create}
        />
      </div>
    </>
  )
}
