import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'

export const names = {
  codex: 'Codex',
  confluence: 'Confluence',
  gitlab: 'GitLab',
} as const
export type Theme = keyof typeof names
export const themeOrder: readonly Theme[] = ['codex', 'confluence', 'gitlab']

export type ThemeMeta = {
  mark: string
  tabTitle: string
  themeColor: string
  usesInitials: boolean
  navLabels: { home: string; games: string; saved: string; mine: string }
  createLabel: string
  searchPlaceholder: string
  commentPlaceholder: string
  entryTitle: string
  entryAction: string
  listCaption: string
  countUnit: string
  brandName: string
  sendLabel: string
}

export const themeMeta: Record<Theme, ThemeMeta> = {
  codex: {
    mark: '/codex-theme.svg',
    tabTitle: 'Codex',
    themeColor: '#ffffff',
    usesInitials: false,
    navLabels: { home: '最近会话', games: '插件', saved: '已收藏', mine: '我的会话' },
    createLabel: '新对话',
    searchPlaceholder: '搜索会话',
    commentPlaceholder: '继续对话…',
    entryTitle: '新对话',
    entryAction: '新对话',
    listCaption: '对话',
    countUnit: ' 个会话',
    brandName: 'Codex',
    sendLabel: '发送',
  },
  confluence: {
    mark: '/confluence-theme.svg',
    tabTitle: 'Confluence',
    themeColor: '#ffffff',
    usesInitials: true,
    navLabels: { home: '为你推荐', games: '应用', saved: '已加星标', mine: '我的页面' },
    createLabel: '创建页面',
    searchPlaceholder: '搜索',
    commentPlaceholder: '添加评论…',
    entryTitle: '空间访问',
    entryAction: '输入邀请码',
    listCaption: '最近评论',
    countUnit: ' 条评论',
    brandName: 'Confluence',
    sendLabel: '发送',
  },
  gitlab: {
    mark: '/gitlab-theme.svg',
    tabTitle: 'Issues · platform / core-service · GitLab',
    themeColor: '#ffffff',
    usesInitials: true,
    navLabels: { home: 'Issues', games: 'Pipelines', saved: 'Bookmarks', mine: 'Assigned' },
    createLabel: 'New issue',
    searchPlaceholder: 'Search issues...',
    commentPlaceholder: 'Write a comment or drag your files here...',
    entryTitle: 'Project Access',
    entryAction: '输入访问码',
    listCaption: 'Recent Issues',
    countUnit: ' issues',
    brandName: 'GitLab',
    sendLabel: 'Comment',
  },
}

const key = 'treehole-theme'
const parse = (value: string | null): Theme =>
  value && Object.prototype.hasOwnProperty.call(names, value) ? (value as Theme) : 'codex'
function initial(): Theme {
  try {
    return parse(localStorage.getItem(key))
  } catch {
    return 'codex'
  }
}

export const Appearance = createContext<{ theme: Theme; choose: (value: Theme) => void }>({
  theme: 'codex',
  choose: () => {},
})

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(initial)
  // Dialogs and the private notes sheet render outside the app root.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) setTheme(parse(event.newValue))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  function choose(value: Theme) {
    setTheme(value)
    try {
      localStorage.setItem(key, value)
    } catch {
      // A restricted browser can still switch for the current visit.
    }
  }
  return <Appearance.Provider value={{ theme, choose }}>{children}</Appearance.Provider>
}

export function useTheme(): Theme {
  return useContext(Appearance).theme
}

export function useConfluence() {
  return useTheme() === 'confluence'
}

export function SpaceArt() {
  return (
    <svg className="space-art" viewBox="0 0 220 132" aria-hidden="true">
      <ellipse cx="109" cy="83" rx="98" ry="39" fill="#f0f6ff" />
      <path fill="#b9d6ff" d="m30 81 33 6-8 29-32-7z" />
      <rect x="53" y="23" width="76" height="90" rx="7" fill="#579dff" transform="rotate(-12 91 68)" />
      <rect
        x="75"
        y="12"
        width="78"
        height="101"
        rx="7"
        fill="#fff"
        stroke="#1868db"
        strokeWidth="3"
        transform="rotate(5 114 63)"
      />
      <g transform="rotate(5 114 63)">
        <path stroke="#1868db" strokeLinecap="round" strokeWidth="6" d="M90 30h26" />
        <path stroke="#b9d6ff" strokeLinecap="round" strokeWidth="4" d="M90 44h47M90 54h36M90 64h45M90 74h27" />
        <rect x="89" y="87" width="19" height="12" rx="2" fill="#4bce97" />
      </g>
      <path fill="#0c66e4" d="M146 71h36q8 0 8 8v23q0 8-8 8h-21l-16 12v-12q-7 0-7-8V79q0-8 8-8Z" />
      <path
        stroke="#fff"
        strokeWidth="4"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m154 91 7 7 13-15"
      />
      <path fill="#ffab00" d="m174 22 3.5 10.5L188 36l-10.5 3.5L174 50l-3.5-10.5L160 36l10.5-3.5z" />
      <circle cx="33" cy="48" r="4" fill="#4bce97" />
      <circle cx="198" cy="59" r="3.5" fill="#8777d9" />
    </svg>
  )
}

// Theme artwork is local. Never fetch a third-party image with a community URL.
export function ThemeMark({ theme, wiki, size = 24 }: { theme?: Theme; wiki?: boolean; size?: number }) {
  const resolved: Theme = theme ?? (wiki ? 'confluence' : 'codex')
  return <img className="theme-mark" alt="" width={size} height={size} src={themeMeta[resolved].mark} />
}

// Only label the signed-in workspace. No post or community in tab history.
export function useWorkspaceTab(themeOrWiki: Theme | boolean) {
  const theme: Theme = typeof themeOrWiki === 'boolean' ? (themeOrWiki ? 'confluence' : 'codex') : themeOrWiki
  useLayoutEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    const color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const originalIcon = icon?.href
    const originalColor = color?.content
    const title = document.title
    const meta = themeMeta[theme]
    if (icon) icon.href = meta.mark
    if (color) color.content = meta.themeColor
    document.title = meta.tabTitle
    return () => {
      if (icon && originalIcon) icon.href = originalIcon
      if (color && originalColor) color.content = originalColor
      if (document.title === meta.tabTitle) document.title = title
    }
  }, [theme])
}

const swatches = ['#0052cc', '#ae2e24', '#206a83', '#7f5f01', '#216e4e', '#5e4db2', '#974f0c', '#943d73']
export function Initials({ name, index, size = 32 }: { name: string; index: number; size?: number }) {
  const first = Array.from(name.trim())[0] || '·'
  return (
    <span
      className="initials"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.44),
        background: swatches[index % swatches.length],
      }}
    >
      {first.toLocaleUpperCase()}
    </span>
  )
}
