// Render reel/index.html frame-by-frame and mux with reel/loop.wav.
// Usage: node scripts/render-reel.mjs [out.mp4]          full render (1080×1920 @30)
//        node scripts/render-reel.mjs --peek DIR t1 t2…   PNG stills at the given times
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
const peek = args[0] === '--peek';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2 });
p.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
await p.goto(pathToFileURL(resolve('reel/index.html')).href);
await p.waitForFunction(() => window.sceneInfo, null, { timeout: 20000 });
const { fps, frames } = await p.evaluate(() => ({ fps: REEL.fps, frames: REEL.frames }));
console.log('scene', await p.evaluate(() => window.sceneInfo), `${frames} frames`);

if (peek) {
  const [, dir, ...times] = args;
  mkdirSync(dir, { recursive: true });
  for (const t of times.map(Number)) {
    await p.evaluate(t => window.render(t), t);
    await p.screenshot({ path: `${dir}/t${t.toFixed(2)}.png`, scale: 'css' });
  }
} else {
  const out = args[0] || 'out/xp-cursor-loop.mp4';
  mkdirSync('out', { recursive: true });
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-', '-i', 'reel/loop.wav',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart',
    '-c:a', 'aac', '-b:a', '256k', '-ar', '44100', '-shortest', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  for (let f = 0; f < frames; f++) {
    await p.evaluate(t => window.render(t), f / fps);
    const png = await p.screenshot({ type: 'png' });
    if (!ff.stdin.write(png)) await new Promise(r => ff.stdin.once('drain', r));
    if (f % 60 === 0) console.log(`frame ${f}/${frames}  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
  ff.stdin.end();
  await new Promise((res, rej) => ff.on('close', c => (c ? rej(new Error(`ffmpeg exit ${c}`)) : res())));
  console.log('wrote', out);
}
await b.close();
