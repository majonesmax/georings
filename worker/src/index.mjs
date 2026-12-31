// georings API: a thin front door for the registry Durable Object.
//   POST /api/submit | edit | close | rekey | verify-start | verify-check | report
// Bots are kept out with Cloudflare Turnstile on the anonymous actions. Nothing about the
// visitor is stored: the IP address is only used, hashed and in memory, for rate limits.
import { DurableObject } from 'cloudflare:workers';
import ringsFile from '../../rings.json';
import metrosFile from '../../metros.json';
import { Registry as Core, UserError } from './registry.mjs';
import { GitHub } from './github.mjs';

const OPS = new Set(['submit', 'edit', 'close', 'rekey', 'verify-start', 'verify-check', 'report']);
const NEEDS_HUMAN = new Set(['submit', 'verify-start', 'report']);
const UA = 'georings-check/1.0 (+https://georings.pirateradio.dev/how-it-works/)';

async function fetchSite(url) {
  return fetch(url, { redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,*/*' }, signal: AbortSignal.timeout(10000) });
}

export class Registry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new Core({
      storage: ctx.storage,
      github: new GitHub({ api: env.GITHUB_API, repo: env.GITHUB_REPO, branch: env.GITHUB_BRANCH, token: env.GITHUB_TOKEN }),
      rings: ringsFile.rings,
      metros: metrosFile.metros,
      siteUrl: env.SITE_URL,
      fetchSite,
    });
  }

  async fetch(request) {
    const { op, args, ip } = await request.json();
    try {
      return Response.json(await this.core.call(op, args, ip));
    } catch (e) {
      if (e instanceof UserError) return Response.json({ ok: false, errors: e.errors }, { status: e.status });
      console.error(op, e);
      return Response.json({ ok: false, errors: ['Something went wrong on our side. Nothing was changed; please try again in a minute.'] }, { status: 500 });
    }
  }
}

async function human(env, token, ip) {
  if (env.TURNSTILE_SECRET === 'disabled') return true; // local dev only
  if (!token) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  return (await r.json()).success === true;
}

// Everything that isn't /api/ is the static site, built by GitHub Actions and served by GitHub Pages.
// Fetched fresh-ish so a new station shows up as soon as its deploy finishes.
async function site(request, url, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const upstream = env.PAGES_ORIGIN.replace(/\/$/, '');
  const res = await fetch(upstream + url.pathname + url.search, { method: request.method, redirect: 'manual', cf: { cacheTtl: 20, cacheEverything: true } });
  const headers = new Headers(res.headers);
  const loc = headers.get('location');
  if (loc) {
    const to = new URL(loc, upstream + url.pathname);
    const base = new URL(upstream + '/');
    if (to.host === base.host && to.pathname.startsWith(base.pathname)) headers.set('location', to.pathname.slice(base.pathname.length - 1) + to.search);
  }
  const type = headers.get('content-type') || '';
  headers.set('cache-control', /html|json/.test(type) ? 'no-cache' : 'public, max-age=3600');
  for (const h of ['x-github-request-id', 'x-served-by', 'x-cache', 'x-cache-hits', 'x-timer', 'x-fastly-request-id', 'via', 'expires']) headers.delete(h);
  if (env.NOINDEX === 'true') headers.set('x-robots-tag', 'noindex');
  return new Response(res.body, { status: res.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const cors = origin && allowed.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'origin' } : {};
    const reply = (status, body) => Response.json(body, { status, headers: { ...cors, 'cache-control': 'no-store' } });

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
    }
    if (!url.pathname.startsWith('/api/') && env.PAGES_ORIGIN) return site(request, url, env);
    const op = url.pathname.replace(/^\/api\//, '');
    if (!url.pathname.startsWith('/api/') || !OPS.has(op)) return reply(404, { ok: false, errors: ['Not found'] });
    if (request.method !== 'POST') return reply(405, { ok: false, errors: ['Use POST'] });
    if (origin && !cors['access-control-allow-origin'] && origin !== url.origin) return reply(403, { ok: false, errors: ['Not allowed from this site'] });

    const raw = await request.text();
    if (raw.length > 20_000) return reply(413, { ok: false, errors: ['That is too much text'] });
    let args;
    try { args = JSON.parse(raw); } catch { return reply(400, { ok: false, errors: ['Bad request'] }); }

    const ip = request.headers.get('cf-connecting-ip') || '';
    if (NEEDS_HUMAN.has(op) && !(await human(env, args.turnstile, ip))) {
      return reply(403, { ok: false, errors: ["We couldn't confirm you're a person. Please try the check again."] });
    }
    delete args.turnstile;

    const stub = env.REGISTRY.get(env.REGISTRY.idFromName('main'));
    const res = await stub.fetch('https://registry/', { method: 'POST', body: JSON.stringify({ op, args, ip }) });
    return reply(res.status, await res.json());
  },
};
