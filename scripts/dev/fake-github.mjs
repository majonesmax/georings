// A stand-in for the slice of GitHub's REST API the registry uses, so the whole submit/edit
// loop runs locally and in tests. In-memory git (blobs, flat trees, commits, refs) with real
// fast-forward checks on ref updates. Optionally backed by a folder: it starts from that
// folder's sites/, data/closed.json and thumbs/, and writes main back to it on every update.
//
//   node scripts/dev/fake-github.mjs     serve on :4322, backed by .dev/repo (seeded from sites/),
//                                        rebuilding dist/ (demo data included) after every change
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TRACKED = (p) => /^sites\/[a-z0-9-]+\.json$/.test(p) || p === 'data/closed.json' || /^thumbs\/[^/]+\.jpg$/.test(p);

export function createFakeGitHub({ dir = null, files = {}, repo = 'owner/repo', onMain = null } = {}) {
  const blobs = new Map(), trees = new Map(), commits = new Map(), refs = new Map();
  const hooks = { beforeAdvance: null };
  const issues = [], pulls = [];
  const sha = (kind, data) => crypto.createHash('sha1').update(`${kind}\0`).update(data).digest('hex');
  const putBlob = (buf) => { const s = sha('blob', buf); blobs.set(s, buf); return s; };
  const putTree = (map) => { const s = sha('tree', JSON.stringify([...map].sort())); trees.set(s, new Map(map)); return s; };
  const putCommit = (c) => { const s = sha('commit', JSON.stringify(c) + Math.random()); commits.set(s, c); return s; };

  // Initial commit from the folder (or the given files).
  const init = new Map();
  const add = (p, buf) => init.set(p, putBlob(buf));
  if (dir) {
    for (const sub of ['sites', 'thumbs']) {
      const d = path.join(dir, sub);
      if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) if (TRACKED(`${sub}/${f}`)) add(`${sub}/${f}`, fs.readFileSync(path.join(d, f)));
    }
    const c = path.join(dir, 'data', 'closed.json');
    if (fs.existsSync(c)) add('data/closed.json', fs.readFileSync(c));
  }
  for (const [p, content] of Object.entries(files)) add(p, Buffer.from(content));
  refs.set('heads/main', putCommit({ tree: putTree(init), parents: [], message: 'initial' }));

  const treeOf = (commitSha) => trees.get(commits.get(commitSha).tree);
  const isAncestor = (anc, of) => {
    const stack = [of];
    while (stack.length) {
      const c = stack.pop();
      if (c === anc) return true;
      stack.push(...(commits.get(c)?.parents || []));
    }
    return false;
  };
  function writeOut(commitSha) {
    if (!dir) return;
    const t = treeOf(commitSha);
    for (const sub of ['sites', 'thumbs']) {
      const d = path.join(dir, sub);
      fs.mkdirSync(d, { recursive: true });
      for (const f of fs.readdirSync(d)) if (TRACKED(`${sub}/${f}`) && !t.has(`${sub}/${f}`)) fs.rmSync(path.join(d, f));
    }
    for (const [p, b] of t) {
      fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      fs.writeFileSync(path.join(dir, p), blobs.get(b));
    }
  }

  function tarGz(commitSha) {
    const root = `${repo.replace('/', '-')}-${commitSha.slice(0, 7)}/`;
    const chunks = [];
    const header = (name, size, type = '0') => {
      const h = Buffer.alloc(512);
      h.write(name, 0, 100);
      h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
      h.write(size.toString(8).padStart(11, '0') + '\0', 124);
      h.write('00000000000\0', 136);
      h.write('        ', 148);
      h.write(type, 156);
      h.write('ustar\0', 257); h.write('00', 263);
      let sum = 0;
      for (const b of h) sum += b;
      h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
      return h;
    };
    chunks.push(header(root, 0, '5'));
    for (const [p, b] of treeOf(commitSha)) {
      const body = blobs.get(b);
      chunks.push(header(root + p, body.length), body, Buffer.alloc((512 - (body.length % 512)) % 512));
    }
    chunks.push(Buffer.alloc(1024));
    return zlib.gzipSync(Buffer.concat(chunks));
  }

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  async function handle(method, pathname, body) {
    const base = `/repos/${repo}`;
    if (!pathname.startsWith(base)) return json(404, { message: 'Not Found' });
    const p = pathname.slice(base.length);
    let m;
    if (method === 'GET' && (m = p.match(/^\/git\/ref\/heads\/(.+)$/))) {
      const s = refs.get(`heads/${m[1]}`);
      return s ? json(200, { ref: `refs/heads/${m[1]}`, object: { sha: s, type: 'commit' } }) : json(404, { message: 'Not Found' });
    }
    if (method === 'GET' && (m = p.match(/^\/git\/commits\/([0-9a-f]+)$/))) {
      const c = commits.get(m[1]);
      return c ? json(200, { sha: m[1], tree: { sha: c.tree }, parents: c.parents.map((x) => ({ sha: x })) }) : json(404, {});
    }
    if (method === 'GET' && (m = p.match(/^\/git\/trees\/([0-9a-f]+)$/))) {
      const t = trees.get(m[1]);
      return t ? json(200, { sha: m[1], truncated: false, tree: [...t].map(([path, s]) => ({ path, mode: '100644', type: 'blob', sha: s })) }) : json(404, {});
    }
    if (method === 'GET' && (m = p.match(/^\/git\/blobs\/([0-9a-f]+)$/))) {
      const b = blobs.get(m[1]);
      return b ? json(200, { sha: m[1], encoding: 'base64', content: b.toString('base64') }) : json(404, {});
    }
    if (method === 'GET' && (m = p.match(/^\/tarball\/(.+)$/))) {
      const c = commits.has(m[1]) ? m[1] : refs.get(`heads/${m[1]}`);
      return new Response(tarGz(c), { status: 200, headers: { 'content-type': 'application/x-gzip' } });
    }
    if (method === 'POST' && p === '/git/trees') {
      const t = new Map(body.base_tree ? trees.get(body.base_tree) : []);
      for (const e of body.tree) {
        if (e.sha === null) t.delete(e.path);
        else t.set(e.path, e.content !== undefined ? putBlob(Buffer.from(e.content)) : e.sha);
      }
      return json(201, { sha: putTree(t) });
    }
    if (method === 'POST' && p === '/git/commits') {
      return json(201, { sha: putCommit({ tree: body.tree, parents: body.parents, message: body.message }) });
    }
    if (method === 'PATCH' && (m = p.match(/^\/git\/refs\/heads\/(.+)$/))) {
      if (hooks.beforeAdvance) { const h = hooks.beforeAdvance; hooks.beforeAdvance = null; await h(); }
      const cur = refs.get(`heads/${m[1]}`);
      if (!body.force && !isAncestor(cur, body.sha)) return json(422, { message: 'Update is not a fast forward' });
      refs.set(`heads/${m[1]}`, body.sha);
      if (m[1] === 'main') { writeOut(body.sha); onMain?.(body.sha); }
      return json(200, { ref: `refs/heads/${m[1]}`, object: { sha: body.sha } });
    }
    if (method === 'POST' && p === '/git/refs') {
      refs.set(body.ref.replace(/^refs\//, ''), body.sha);
      return json(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === 'POST' && p === '/pulls') {
      const n = pulls.length + issues.length + 1;
      pulls.push({ number: n, ...body });
      return json(201, { number: n, html_url: `https://github.com/${repo}/pull/${n}` });
    }
    if (method === 'POST' && p === '/issues') {
      const n = pulls.length + issues.length + 1;
      issues.push({ number: n, ...body });
      return json(201, { number: n, html_url: `https://github.com/${repo}/issues/${n}` });
    }
    return json(404, { message: `fake GitHub has no ${method} ${p}` });
  }

  /** A fetch() that answers like api.github.com. */
  async function fakeFetch(input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const body = init.body ? JSON.parse(init.body) : null;
    return handle((init.method || 'GET').toUpperCase(), url.pathname, body);
  }

  /** Commits straight to main, as if someone else pushed (tests use it to force a conflict). */
  function pushOutside(path, content) {
    const head = refs.get('heads/main');
    const t = new Map(treeOf(head));
    t.set(path, putBlob(Buffer.from(content)));
    const c = putCommit({ tree: putTree(t), parents: [head], message: 'outside push' });
    refs.set('heads/main', c);
    writeOut(c);
  }
  const fileAt = (p, ref = 'heads/main') => { const b = treeOf(refs.get(ref)).get(p); return b ? blobs.get(b).toString() : null; };

  return { fetch: fakeFetch, handle, hooks, issues, pulls, refs, pushOutside, fileAt, mainFiles: () => [...treeOf(refs.get('heads/main')).keys()] };
}

// ---- local dev server ----------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const dir = path.join(ROOT, '.dev', 'repo');
  if (!fs.existsSync(dir) || process.argv.includes('--reset')) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'sites'), path.join(dir, 'sites'), { recursive: true });
    if (fs.existsSync(path.join(ROOT, 'data', 'closed.json'))) fs.cpSync(path.join(ROOT, 'data', 'closed.json'), path.join(dir, 'data', 'closed.json'));
  }
  let building = null, again = false;
  const rebuild = () => {
    if (building) { again = true; return; }
    const t = Date.now();
    building = spawn(process.execPath, [path.join(ROOT, 'scripts/build.mjs'), '--demo'], { env: { ...process.env, GEORINGS_DATA: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
    building.on('exit', (code) => {
      console.log(code === 0 ? `  ↻ rebuilt dist/ in ${Date.now() - t} ms` : '  ✗ build failed');
      building = null;
      if (again) { again = false; rebuild(); }
    });
  };
  const gh = createFakeGitHub({ dir, repo: 'majonesmax/georings', onMain: (s) => { console.log(`main → ${s.slice(0, 7)}`); rebuild(); } });
  const PORT = Number(process.env.PORT) || 4322;
  http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const r = await gh.handle(req.method, new URL(req.url, 'http://x').pathname, raw ? JSON.parse(raw) : null);
    console.log(`${req.method} ${req.url} → ${r.status}`);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  }).listen(PORT, () => console.log(`fake GitHub on http://localhost:${PORT}, backed by ${path.relative(ROOT, dir)}/`));
  rebuild();
}
