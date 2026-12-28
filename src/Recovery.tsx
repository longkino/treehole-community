import { Button } from './controls'
import { Component, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { Modal } from './ui'

// A lazy module can disappear while an existing tab is open during a deployment.
// Keep a failed game isolated so the member can still use the rest of the app.
export class Recovery extends Component<{ children: ReactNode; close?: () => void }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    const { close } = this.props
    const refresh = (
      <Button className="button primary" onClick={() => location.reload()}>
        <RefreshCw size={18} />
        重新加载
      </Button>
    )
    if (close)
      return (
        <Modal title="游戏暂时无法打开" close={close}>
          <div className="stack">
            <p role="alert">这款游戏加载失败。可以回到大厅试试其他游戏，或重新加载页面。</p>
            {refresh}
            <Button className="button soft" onClick={close}>
              返回大厅
            </Button>
          </div>
        </Modal>
      )
    return (
      <main className="entry">
        <div className="entry-card">
          <div className="entry-content stack">
            <h1>树洞暂时无法打开</h1>
            <p role="alert">请检查网络连接，重新加载页面。</p>
            {refresh}
          </div>
        </div>
      </main>
    )
  }
}
