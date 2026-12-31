// Captures a 16:9 still of each site into thumbs/<slug>.jpg with headless Chromium.
//   node scripts/thumbs.mjs            only sites without a thumbnail
//   node scripts/thumbs.mjs --all      refresh everything
//   node scripts/thumbs.mjs slug ...   just these
// Skipped: sites with "image" in their entry, and sites with a hand-made thumbs/<slug>.custom.jpg.
// Many three.js sites open on an intro overlay or are too heavy for software WebGL; a custom thumb fixes both.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { loadSites, THUMBS_DIR } from './lib/core.mjs';

const args = process.argv.slice(2);
const all = args.includes('--all');
const only = args.filter((a) => !a.startsWith('--'));
const todo = loadSites().filter((s) =>
  !s.image && !fs.existsSync(path.join(THUMBS_DIR, `${s.slug}.custom.jpg`)) && (only.length ? only.includes(s.slug) : all || !fs.existsSync(path.join(THUMBS_DIR, `${s.slug}.jpg`))));

if (!todo.length) { console.log('nothing to capture'); process.exit(0); }

// SwiftShader gives headless Chromium a software WebGL, which three.js scenes need.
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, userAgent: undefined });
let failed = 0;
for (const s of todo) {
  const page = await ctx.newPage();
  try {
    await page.goto(s.url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForTimeout(9000); // let scenes stream in and settle
    await page.screenshot({ path: path.join(THUMBS_DIR, `${s.slug}.jpg`), type: 'jpeg', quality: 78, timeout: 90000 });
    console.log(`✓ ${s.slug}`);
  } catch (e) {
    failed++;
    console.log(`✗ ${s.slug}: ${e.message.split('\n')[0]}`);
  } finally {
    await page.close();
  }
}
await browser.close();
process.exit(failed === todo.length ? 1 : 0);
