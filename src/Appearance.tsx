import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'

export const names = { codex: 'Codex', confluence: 'Confluence' }
type Theme = keyof typeof names
const key = 'treehole-theme'
const parse = (value: string | null): Theme => (value === 'confluence' ? 'confluence' : 'codex')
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

export function useConfluence() {
  return useContext(Appearance).theme === 'confluence'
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
export function ThemeMark({ wiki, size = 24 }: { wiki: boolean; size?: number }) {
  return <img className="theme-mark" alt="" width={size} height={size} src={markPath(wiki)} />
}

const markPath = (wiki: boolean) => (wiki ? '/confluence-theme.svg' : '/codex-theme.svg')

// Only label the signed-in workspace. No post or community in tab history.
export function useWorkspaceTab(wiki: boolean) {
  useLayoutEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    const original = icon?.href
    const title = document.title
    const label = wiki ? 'Confluence' : 'Codex'
    if (icon) icon.href = markPath(wiki)
    document.title = label
    return () => {
      if (icon && original) icon.href = original
      if (document.title === label) document.title = title
    }
  }, [wiki])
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
