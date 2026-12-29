// The only offline document is embedded here. Never cache the app, requests,
// API responses, invitations, account data, or fall back on an HTTP error.
const offline = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>树洞</title>
<style>
body{margin:0;display:grid;place-items:center;min-height:100vh;min-height:100dvh;
font:14px/1.6 system-ui,sans-serif;color:#686868;background:#fff;text-align:center}
main{padding:24px}h1{font-size:20px;font-weight:550;color:#19191b;margin:12px 0 6px}
p{margin:0}
</style>
<main>
<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor"
stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
<path d="M3 3l18 18M2 8Q4 6 6 5M11 4Q17 4 22 8M5 12Q7 10 10 9M15 9Q17 10 19 12M8 16Q11 13 14 14M12 20h.01"/>
</svg>
<h1>暂时无法连接</h1>
<p>网络恢复后会自动重试，也可以手动刷新。</p>
</main>
<script>
// A page may see connectivity return just before its worker's network resumes.
let retry
window.addEventListener('online', () => {
  clearTimeout(retry)
  retry = setTimeout(() => { if (navigator.onLine) location.reload() }, 750)
})
</script>
</html>`

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.mode !== 'navigate') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || !['/', '/index.html'].includes(url.pathname)) return
  event.respondWith(
    fetch(request, { cache: 'no-store' }).catch(
      () =>
        new Response(offline, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Frame-Options': 'DENY',
          },
        }),
    ),
  )
})
