// Weekly health check. Updates data/health.json; a site with `dormantAfterFailures`
// consecutive failures is skipped in ring hops (and shown dimmed) until it answers again.
import { loadSites, loadHealth, writeJSON, HEALTH_FILE } from './lib/core.mjs';

const sites = loadSites();
const prev = loadHealth();
const now = new Date().toISOString();

async function check(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctl.signal,
      headers: { 'user-agent': 'georings-linkcheck/1.0 (+https://georings.pirateradio.dev/how-it-works/)' },
    });
    await res.body?.cancel();
    return { ok: res.status < 400, code: res.status };
  } catch (e) {
    return { ok: false, code: e.name === 'AbortError' ? 'timeout' : 'error' };
  } finally {
    clearTimeout(timer);
  }
}

const next = {};
const queue = [...sites];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let s; (s = queue.shift()); ) {
    const r = await check(s.url);
    const p = prev[s.slug] || {};
    next[s.slug] = {
      code: r.code,
      lastCheck: now,
      lastOk: r.ok ? now : p.lastOk || null,
      failures: r.ok ? 0 : (p.failures || 0) + 1,
    };
    console.log(`${r.ok ? '✓' : '✗'} ${s.slug} ${r.code}`);
  }
}));

writeJSON(HEALTH_FILE, Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]])));
