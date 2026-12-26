import { build } from 'vite'
import { webkit, chromium } from 'playwright'
import assert from 'node:assert/strict'
const result = await build({configFile:false,logLevel:'silent',build:{write:false,lib:{entry:'src/audio.ts',name:'AudioModule',formats:['iife']}}})
const code=(Array.isArray(result)?result[0]:result).output[0].code
for(const browserType of [webkit,chromium]){
const browser=await browserType.launch()
try {
 const page=await browser.newPage()
 await page.addScriptTag({content:code})
 const audio=await page.evaluate(async()=>{
  const results=[]
  for (const side of [0,1]) for (const operation of ['test','live','pause']) {
   const context=new OfflineAudioContext(2,48000,48000)
   const bus=new AudioModule.OutputBus(context,'stereo',[1,1])
   if(operation==='test')bus.check(side);else bus.play(side, new Int16Array(4800).fill(12000))
   if(operation==='pause')bus.clear()
   const output=await context.startRendering()
   results.push([side,operation,...[0,1].map(i=>output.getChannelData(i).reduce((p,v)=>Math.max(p,Math.abs(v)),0))])
  }
  return results
 })
 console.log(browserType.name(),audio)
 for(const [side,operation,left,right] of audio){
   assert.equal(side===0?right:left,0)
   assert.equal((side===0?left:right)>0.1,operation!=='pause')
 }
} finally { await browser.close() }
}
