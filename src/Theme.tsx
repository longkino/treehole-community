import { useContext } from 'react'
import { Check, Palette } from 'lucide-react'
import { Button } from './controls'
import { Menu } from './ui'
import { Appearance, ThemeMark, names } from './Appearance'

export function ThemeMenu() {
  const { theme, choose } = useContext(Appearance)
  return (
    <Menu
      name="切换主题"
      description={'当前主题为' + names[theme]}
      className="theme-picker"
      align="right"
      label={
        <span className="tool" data-hint="切换主题">
          <Palette size={18} />
        </span>
      }
    >
      <small>外观主题</small>
      {(['codex', 'confluence'] as const).map((id) => (
        <Button key={id} aria-pressed={id === theme} onClick={() => choose(id)}>
          <ThemeMark wiki={id === 'confluence'} size={25} />
          {names[id]}
          {theme === id && <Check size={16} aria-hidden="true" />}
        </Button>
      ))}
    </Menu>
  )
}
