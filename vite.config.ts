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
    const list = ['/', '/icon.svg', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest',
      ...Object.keys(bundle).filter(name => name.startsWith('assets/')).map(name => '/' + name)]
    const id = 'hi-there-' + Date.now()
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: `
const cacheName = ${JSON.stringify(id)}, shell = ${JSON.stringify(list)};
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

export default defineConfig({ define: { __VERSION__: JSON.stringify(version) }, plugins: [react(), offline], build: { target: 'safari17', assetsInlineLimit: 0 } })
