// Screenshot a page in real Chrome (H.264 video and WebGL work there; Playwright's bundled Chromium has no H.264).
//   node scripts/shot-show.mjs "<url>" out.png [--wait=1500] [--eval="T.act('strike')"] [--after=400] [--size=1100x760] [--sel=#cv]
// --eval runs in the page after --wait; the shot is taken --after ms later. --sel screenshots one element.
// Console errors and page errors are printed, so a broken shader shows up here.
import { chromium } from 'playwright';
const [url, out = 'shot.png', ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map(a => { const m = a.match(/^--([^=]+)=?(.*)$/s); return [m[1], m[2]]; }));
const [vw, vh] = (opt.size || '1100x760').split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
p.on('console', m => { if (['error', 'warning'].includes(m.type())) console.log(`[${m.type()}]`, m.text()); });
p.on('pageerror', e => console.log('[pageerror]', e.message));
await p.goto(url);
await p.waitForTimeout(+(opt.wait || 1500));
if (opt.eval) { const r = await p.evaluate(opt.eval); if (r !== undefined) console.log('eval →', JSON.stringify(r)); }
await p.waitForTimeout(+(opt.after || 300));
if (opt.sel) await p.locator(opt.sel).screenshot({ path: out }); else await p.screenshot({ path: out });
await b.close();
console.log('wrote', out);
