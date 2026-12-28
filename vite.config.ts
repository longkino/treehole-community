import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Missing } from './src/Missing.js'
import { createRequire } from 'node:module'

const requireFromProject = createRequire(import.meta.url)

export default defineConfig({
  plugins: [
    react(),
    // Phaser publishes a core entry and compile-time switches for custom builds.
    // Keep physics, sound plugins and WebGL out of the phone's board-game download.
    {
      name: 'party-canvas-runtime',
      apply: 'build',
      enforce: 'pre',
      config: () => ({
        resolve: {
          alias: [{ find: /^phaser$/, replacement: requireFromProject.resolve('phaser/src/phaser-core.js') }],
        },
      }),
      transform(code, id) {
        if (!id.includes('/phaser/src/')) return
        return code
          .replace(
            /typeof (CANVAS_RENDERER|WEBGL_RENDERER|WEBGL_DEBUG|FEATURE_SOUND|PLUGIN_CAMERA3D|PLUGIN_FBINSTANT)\b/g,
            (_, flag) => (flag === 'CANVAS_RENDERER' ? 'true' : 'false'),
          )
          .replace('global.Phaser = Phaser;', '')
      },
    },
    {
      name: 'treehole-static-headers',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        this.emitFile({
          type: 'asset',
          fileName: '404.html',
          source: '<!doctype html>' + renderToStaticMarkup(createElement(Missing)),
        })
        // Workers Static Assets allows 100 rules. Never cache a missing
        // chunk's error page under an immutable script URL.
        const files = Object.keys(bundle).filter((name) =>
          /^assets\/[\w.-]+-[\w-]{8}\.(?:js|css|woff2)$/.test(name),
        )
        // Prefer scripts and styles, then the common CJK font subsets
        // numbered 1, 2, ... . The rest keep the default ETag check.
        const compare = new Intl.Collator('en', { numeric: true }).compare
        const paths = files.sort(
          (a, b) => Number(a.endsWith('.woff2')) - Number(b.endsWith('.woff2')) || compare(a, b),
        )
        const rules = [
          '/*\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n  X-Content-Type-Options: nosniff',
          ...paths
            .slice(0, 99)
            .map((file) => '/' + file + '\n  Cache-Control: public, max-age=31536000, immutable'),
        ]
        this.emitFile({ type: 'asset', fileName: '_headers', source: rules.join('\n\n') + '\n' })
      },
    },
  ],
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/.data/**',
        '**/.wrangler/**',
        '**/.dev.vars*',
        '**/*.sqlite*',
      ],
    },
    proxy: {
      '/api': { target: 'http://127.0.0.1:' + (process.env.PORT || 8787), ws: true, changeOrigin: false },
    },
  },
})
