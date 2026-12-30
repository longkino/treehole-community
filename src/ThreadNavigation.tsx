import { useState } from 'react'
import {
  Search,
  SquarePen,
  ArrowLeft,
  MessageCircle,
  Pin,
  PanelLeft,
  ListFilter,
  Check,
  SquareTerminal,
  ChevronDown,
  ChevronRight,
  ArrowRight,
  FolderGit2,
  BookOpen,
  Clock3,
  Settings2,
} from 'lucide-react'
import { Button, TextField, Label } from './controls'
import { ThemeMark, names, themeMeta, useTheme } from './Appearance'
import { type Community, type Post, relative } from './model'
import { WikiReader } from './WikiPage'
import { Menu } from './ui'
import { ThemeMenu } from './Theme'

type Page = { post: Post; space: string }

function excerpt(post: Post) {
  const chars = Array.from(post.content.trim().split('\n')[0])
  return chars.slice(0, 30).join('') + (chars.length > 30 ? '…' : '')
}

type Layout = Page & { collapsed: boolean; toggle: () => void; back: () => void }
export function ThreadTitle({ post, space, back, notes, collapsed, toggle }: Layout & { notes: () => void }) {
  const theme = useTheme()
  const wiki = theme === 'confluence'
  const meta = themeMeta[theme]
  return (
    <>
      <Button className="tool back-to-list" aria-label="返回列表" onClick={back}>
        <ArrowLeft size={17} />
      </Button>
      <span className="mobile-mark">
        <ThemeMark theme={theme} size={20} />
      </span>
      {wiki ? (
        <div className="thread-title">
          <MessageCircle size={17} />
          <h2>页面评论</h2>
        </div>
      ) : (
        <>
          {collapsed && (
            <Button aria-label="展开会话侧栏" className="tool nav-expand" onClick={toggle}>
              <PanelLeft size={16} />
            </Button>
          )}
          <div className="thread-title">
            <h2 className="truncate">{excerpt(post)}</h2>
            <span className="truncate">{theme === 'vscode' ? `${space} · ${meta.brandName}` : space}</span>
          </div>
          <div className="chat-tools">
            {theme === 'codex' && (
              <>
                <Button onClick={back} aria-label="所有会话" className="chat-action">
                  <BookOpen size={14} />
                  打开
                  <ChevronDown size={12} />
                </Button>
                <Button
                  onClick={() =>
                    document.querySelector<HTMLTextAreaElement>('.thread-view .comment-form textarea')?.focus()
                  }
                  className="chat-action"
                >
                  <MessageCircle size={14} />
                  回复
                </Button>
              </>
            )}
            <Button className="tool" aria-label="本地便签" onClick={notes}>
              <SquareTerminal size={15} />
            </Button>
          </div>
        </>
      )}
      <div className="thread-header-theme">
        <ThemeMenu />
      </div>
    </>
  )
}
type Navigation = Layout & {
  pages: Post[]
  create: () => void
  open: (p: Post) => void
  disabled: boolean
  avatar: number
  community: Community
}
function shortTime(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60000)
  return minutes < 1
    ? '刚刚'
    : minutes < 60
      ? minutes + 'm'
      : minutes < 1440
        ? Math.floor(minutes / 60) + 'h'
        : Math.floor(minutes / 1440) + 'd'
}
export function ThreadSidebar({
  pages,
  post,
  space,
  create,
  open,
  disabled,
  avatar,
  community,
  back,
  collapsed,
  toggle,
}: Navigation) {
  const theme = useTheme()
  const wiki = theme === 'confluence'
  const meta = themeMeta[theme]
  const [query, setQuery] = useState('')
  const [project, expand] = useState(true)
  const [mode, setMode] = useState<'all' | 'mine' | 'saved'>('all')
  function list(search: string) {
    const needle = search.trim().toLowerCase()
    const matching = pages.filter(
      (p) =>
        (wiki || mode === 'all' || (mode === 'mine' ? p.mine : p.saved)) &&
        (!needle || p.content.toLowerCase().includes(needle)),
    )
    const visible = matching.slice(0, 40)
    if (!needle && (wiki || mode === 'all') && !visible.some((p) => p.id === post.id)) visible.unshift(post)
    return (
      <>
        {!visible.length && <p className="hint">已加载的内容中没有匹配项</p>}
        {visible.map((p) => (
          <Button
            key={p.id}
            className={'rail-link thread-link' + (p.id === post.id ? ' active' : '')}
            aria-current={p.id === post.id ? 'page' : undefined}
            disabled={disabled && p.id !== post.id}
            aria-label={(wiki ? '打开页面 ' : '切换会话 ') + excerpt(p)}
            onClick={() => open(p)}
          >
            {wiki ? <MessageCircle size={15} /> : p.saved ? <Pin size={13} /> : null}
            <span className="truncate">{excerpt(p)}</span>
            <time>{wiki ? relative(p.createdAt) : shortTime(p.createdAt)}</time>
          </Button>
        ))}
      </>
    )
  }
  if (wiki)
    return (
      <WikiReader
        space={space}
        post={post}
        avatar={avatar}
        community={community}
        create={create}
        disabled={disabled}
        back={back}
      >
        {list}
      </WikiReader>
    )
  if (collapsed) return null
  const idx = pages.findIndex((p) => p.id === post.id)
  const older = idx >= 0 ? pages[idx + 1] : undefined
  return (
    <aside className="thread-nav">
      <div className="cx-window">
        <ThemeMark theme={theme} size={18} />
        <span>{names[theme]}</span>
        <Button className="tool" aria-label="收起会话侧栏" onClick={toggle}>
          <PanelLeft size={15} />
        </Button>
        <Button className="tool" aria-label="回到列表" onClick={back}>
          <ArrowLeft size={16} />
        </Button>
        <Button
          className="tool"
          aria-label="下一条会话"
          disabled={!older || disabled}
          onClick={() => older && open(older)}
        >
          <ArrowRight size={16} />
        </Button>
      </div>
      <div className="thread-actions">
        <Button className="rail-link" disabled={disabled} onClick={create}>
          <SquarePen size={15} />
          {meta.createLabel}
        </Button>
        <Label className="page-search">
          <Search size={15} />
          <TextField
            aria-label="在已加载内容中搜索"
            placeholder={meta.searchPlaceholder}
            value={query}
            autoComplete="off"
            maxLength={100}
            onChange={(e) => setQuery(e.target.value)}
          />
        </Label>
        <Button className="rail-link" onClick={back}>
          <Clock3 size={15} />
          {meta.navLabels.home}
        </Button>
        <Button
          className={'rail-link' + (mode === 'saved' ? ' active' : '')}
          aria-pressed={mode === 'saved'}
          onClick={() => setMode(mode === 'saved' ? 'all' : 'saved')}
        >
          <Pin size={15} />
          {meta.navLabels.saved}
        </Button>
      </div>
      <div className="rail-caption">
        {theme === 'codex' ? '项目' : meta.listCaption}
        <Menu name="筛选会话" align="right" label={<ListFilter size={15} />}>
          {(['all', 'mine', 'saved'] as const).map((id, i) => (
            <Button key={id} onClick={() => setMode(id)}>
              {['所有会话', '我发起的', '已收藏'][i]}
              {id === mode && <Check size={14} />}
            </Button>
          ))}
        </Menu>
        <Button aria-label="发起会话" className="tool" disabled={disabled} onClick={create}>
          <SquarePen size={14} />
        </Button>
      </div>
      <Button className="thread-space" onClick={() => expand(!project)} aria-expanded={project}>
        <FolderGit2 size={15} />
        <bdi className="truncate">{space}</bdi>
        {project ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </Button>
      <div className="rail-scroll">{(project || query) && list(query)}</div>
      <Button
        className="cx-settings"
        onClick={() => document.querySelector<HTMLButtonElement>('.thread-header-theme .menu-toggle')?.click()}
      >
        <Settings2 size={16} />
        外观设置
      </Button>
    </aside>
  )
}
