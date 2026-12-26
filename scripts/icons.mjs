import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
const icon = readFileSync('public/icon.svg', 'utf8')
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  for (const width of [180, 192, 512]) {
    await page.setViewportSize({ width, height: width })
    await page.setContent('<style>body{margin:0}svg{width:100%;height:100%}</style>' + icon)
    await page.screenshot({path: 'public/' + (width === 180 ? 'apple-touch-icon' : 'icon-' + width) + '.png'})
  }
} finally { await browser.close() }
