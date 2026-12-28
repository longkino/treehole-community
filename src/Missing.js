import { createElement } from 'react'
import { Link } from './Link.js'

// This view is imported by the Vite config and rendered once at build time.
// Keep it runnable with the native config loader as well as the bundler.
const css = `
          body { margin:0; display:grid; place-items:center; min-height:100svh; background:#f5f4ed; color:#26251f; font:16px/1.6 system-ui,sans-serif }
          main { text-align:center; margin:16px; max-width:28rem; padding:30px 22px; border-radius:24px; background:#fffefa; border:1px solid #e7e5da }
          h1 { margin:10px 0; font-size:24px }
          p { margin:0 0 22px; color:#63645c; text-wrap:balance }
          .back { display:inline-block; background:#ce430f; font-weight:650; color:white; text-decoration:none; padding:10px 24px; border-radius:14px }
          .back:hover { background:#b53c0a }
          .back:focus-visible { outline:3px solid currentColor; outline-offset:-6px }
        `
export function Missing() {
  return createElement(
    'html',
    { lang: 'zh-CN' },
    createElement(
      'head',
      null,
      createElement('meta', { charSet: 'utf-8' }),
      createElement('meta', {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      }),
      createElement('meta', { name: 'robots', content: 'noindex, nofollow' }),
      createElement('meta', { name: 'referrer', content: 'no-referrer' }),
      createElement('link', { rel: 'icon', href: '/treehole.svg' }),
      createElement('title', null, '未找到页面 · 树洞'),
      createElement('style', null, css),
    ),
    createElement(
      'body',
      null,
      createElement(
        'main',
        null,
        createElement('img', {
          src: '/treehole.svg',
          width: 62,
          height: 62,
          alt: '树洞',
        }),
        createElement('h1', null, '找不到这个页面'),
        createElement('p', null, '请检查链接是否完整，或回到树洞入口。'),
        createElement(Link, { href: '/', className: 'back' }, '回到树洞'),
      ),
    ),
  )
}
