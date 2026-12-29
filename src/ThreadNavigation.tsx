import { useState } from 'react'
import { Search, SquarePen, Plus, ArrowLeft, FolderClosed, FileText, BookOpen, Lock } from 'lucide-react'
import { Button, TextField, Label } from './controls'
import { ThemeMark, useConfluence } from './Appearance'
import { relative, type Post } from './model'

type Page = { post: Post; space: string }

function excerpt(post: Post) {
  const chars = Array.from(post.content.trim().split('\n')[0])
  return chars.slice(0, 30).join('') + (chars.length > 30 ? '…' : '')
}

export function ThreadTitle({ post, space, back }: Page & { back: () => void }) {
  const wiki = useConfluence()
  return (
    <>
      <Button className="tool back-to-list" aria-label="返回列表" onClick={back}>
        <ArrowLeft size={18} />
      </Button>
      <span className="mobile-mark">
        <ThemeMark wiki={wiki} />
      </span>
      <div className="thread-title">
        <span className="thread-path">
          {wiki ? <BookOpen size={16} /> : <FolderClosed size={15} />}
          <bdi className="truncate">{space}</bdi>
          <span>/</span>
        </span>
        <h2 className="truncate">{wiki ? post.category : excerpt(post)}</h2>
        {wiki && <Lock size={13} aria-label="仅成员可见" />}
      </div>
    </>
  )
}

export function ThreadSidebar({
  pages,
  post,
  space,
  open,
  create,
  disabled,
}: Page & { pages: Post[]; create: () => void; open: (p: Post) => void; disabled: boolean }) {
  const wiki = useConfluence()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const matches = needle ? pages.filter((p) => p.content.toLowerCase().includes(needle)) : pages
  const visible = matches.slice(0, 25)
  if (!needle && !visible.some((p) => p.id === post.id)) visible.unshift(post)
  return (
    <aside className="thread-nav">
      <div className="thread-brand">
        <ThemeMark wiki={wiki} />
        {wiki ? 'Confluence' : 'Codex'}
      </div>
      <div className="thread-actions">
        <Button className="rail-link" disabled={disabled} onClick={create}>
          {wiki ? <Plus size={17} /> : <SquarePen size={17} />}
          {wiki ? '创建页面' : '新对话'}
        </Button>
        <Label className="page-search">
          <Search size={16} />
          <TextField
            autoComplete="off"
            aria-label="在已加载内容中搜索"
            placeholder={wiki ? '查找页面' : '搜索会话'}
            value={query}
            maxLength={100}
            onChange={(e) => setQuery(e.target.value)}
          />
        </Label>
      </div>
      <div className="thread-space">
        {wiki ? <BookOpen size={17} /> : <FolderClosed size={17} />}
        <bdi className="truncate">{space}</bdi>
      </div>
      <div className="rail-caption">{wiki ? '页面' : '会话'}</div>
      <div className="rail-scroll">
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
            {wiki && <FileText size={16} />}
            <span className="truncate">{excerpt(p)}</span>
            <time>{relative(p.createdAt)}</time>
          </Button>
        ))}
      </div>
    </aside>
  )
}
