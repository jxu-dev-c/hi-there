import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { version } from './package.json'

// A build-scoped offline shell. No API responses, mic buffers or user data in Cache Storage.
const offline: Plugin = {
  name: 'offline-shell',
  apply: 'build',
  enforce: 'post',
  generateBundle(_opts, bundle) {
    const list = ['./', 'icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest',
      ...Object.keys(bundle).filter(name => name.startsWith('assets/'))]
    const id = 'hi-there-' + Date.now()
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: `
const cacheName = ${JSON.stringify(id)}, shell = ${JSON.stringify(list)}.map(path => new URL(path, self.location).pathname);
self.addEventListener("install", e => e.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  await cache.addAll(shell);
  await self.skipWaiting();
})()));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("hi-there-") && k !== cacheName) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || e.request.method !== "GET" || !shell.includes(url.pathname)) return;
  e.respondWith((async () => {
    if (e.request.mode === "navigate") {
      try {
        const page = await fetch(e.request);
        if (page.ok) return page;
      } catch { /* Open the installed version while offline. */ }
    }
    const cache = await caches.open(cacheName);
    return (await cache.match(url.pathname)) || fetch(e.request);
  })());
});` })
  },
}

// GitHub Pages cannot send headers. The web edition may only contact OpenAI.
const policy: Plugin = {
  name: 'static-policy',
  transformIndexHtml: () => [{ tag: 'meta', injectTo: 'head-prepend', attrs: {
    'http-equiv': 'Content-Security-Policy',
    content: "default-src 'self'; connect-src 'self' https://api.openai.com; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'",
  } }],
}

// `--mode static` builds the web edition. It runs from any HTTPS folder without a server.
export default defineConfig(({ mode }) => {
  const web = mode === 'static'
  return {
    base: web ? './' : '/', plugins: [react(), offline, web && policy],
    define: { __VERSION__: JSON.stringify(version) },
    build: { target: 'safari17', assetsInlineLimit: 0, outDir: web ? 'dist-web' : 'dist' },
  }
})
