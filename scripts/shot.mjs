import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
const [file = 'gallery.html', out = 'gallery.png'] = process.argv.slice(2);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
await p.goto(pathToFileURL(file).href);
await p.waitForTimeout(700);
await p.screenshot({ path: out, fullPage: true });
await b.close();
