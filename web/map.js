// georings transit map. Plain SVG, no dependencies.
// Two levels: the world (one hub per metro, type lines between them) and a metro (one
// station per site, type lines plus the metro's local loop, stubs where lines leave town).
// Layout is schematic: real positions, spread out by rank, snapped to a grid, drawn at 0/45/90°.

const DATA = JSON.parse(document.getElementById('georings-data').textContent);
// This map is Earth. Off-world stations (the Moon, Mars) live in the directory under Regional › Off-world.
{
  const away = new Set(DATA.sites.filter((s) => s.place.body || s.place.world).map((s) => s.slug));
  if (away.size) {
    DATA.sites = DATA.sites.filter((s) => !away.has(s.slug));
    DATA.metros = DATA.metros.filter((m) => !m.body && !m.world);
    for (const r of DATA.rings) { r.all = r.all.filter((s) => !away.has(s)); r.members = r.members.filter((s) => !away.has(s)); }
    for (const id of Object.keys(DATA.spots || {})) if (DATA.spots[id].sites.some((s) => away.has(s))) delete DATA.spots[id];
  }
}
const S = Object.fromEntries(DATA.sites.map((s) => [s.slug, s]));
const R = Object.fromEntries(DATA.rings.map((r) => [r.id, r]));
const M = Object.fromEntries(DATA.metros.map((m) => [m.id, m]));
const TYPE = DATA.rings.filter((r) => r.kind === 'type');
const RING_ORDER = Object.fromEntries(DATA.rings.map((r, i) => [r.id, i]));
const DEG = Math.PI / 180;
const UNIT = 30;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const f1 = (n) => Math.round(n * 10) / 10;
const svg = $('#map');

const state = { metro: null, line: null, sel: null, hover: null };
let view = { k: 1, x: 0, y: 0 };
let fitK = 1;
let layout = null;

const metroView = (slug) => (M[S[slug].metro].sites.length >= 2 ? S[slug].metro : null);
const SPOTS = DATA.spots || {};
const nodeFor = (slug) => (state.metro ? layout?.nodeOf?.[slug] || slug : S[slug].metro);
const typeLinesOf = (s) => s.lines.filter((l) => R[l].kind === 'type');

// ---- layout -------------------------------------------------------------------
function merc(lat, lon) {
  const la = Math.max(-85, Math.min(85, lat));
  return [lon * DEG, -Math.log(Math.tan(Math.PI / 4 + (la * DEG) / 2))];
}

/** Assigns integer grid coordinates (gx, gy) to nodes: geography, evened out by rank, snapped to a free grid cell. */
function schematize(nodes, density) {
  const n = nodes.length;
  if (n === 1) { nodes[0].gx = 0; nodes[0].gy = 0; return; }
  const P = nodes.map((nd) => merc(nd.lat, nd.lon));
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const span = Math.max(x1 - x0, y1 - y0) || 1;
  const W = (x1 - x0) / span, H = (y1 - y0) / span;
  const rank = (arr, ext) => {
    const idx = arr.map((_, i) => i).sort((a, b) => arr[a] - arr[b]);
    const r = new Array(n);
    idx.forEach((i, k) => (r[i] = (k / (n - 1)) * ext));
    return r;
  };
  const rx = rank(xs, W), ry = rank(ys, H);
  const a = 0.6; // how much to even out dense areas
  const bx = xs.map((v, i) => (1 - a) * ((v - x0) / span) + a * rx[i]);
  const by = ys.map((v, i) => (1 - a) * ((v - y0) / span) + a * ry[i]);
  const cell = Math.max(W, H) / Math.max(4, Math.ceil(Math.sqrt(n) * density));
  const taken = new Set();
  const order = nodes.map((_, i) => i).sort((i, j) => (nodes[j].w || 1) - (nodes[i].w || 1) || nodes[i].id.localeCompare(nodes[j].id));
  for (const i of order) {
    const fx = bx[i] / cell, fy = by[i] / cell, cx = Math.round(fx), cy = Math.round(fy);
    let best = null, bd = Infinity;
    for (let r = 0; r < 40 && (!best || r <= Math.sqrt(bd) + 1); r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || taken.has(`${cx + dx},${cy + dy}`)) continue;
        const d = (cx + dx - fx) ** 2 + (cy + dy - fy) ** 2;
        if (d < bd) { bd = d; best = [cx + dx, cy + dy]; }
      }
    }
    [nodes[i].gx, nodes[i].gy] = best;
    taken.add(`${best[0]},${best[1]}`);
  }
}

function pairsOf(list) {
  if (list.length < 2) return [];
  if (list.length === 2) return [[list[0], list[1]]];
  return list.map((x, i) => [x, list[(i + 1) % list.length]]);
}

function buildWorld() {
  const nodes = DATA.metros.map((m) => ({ id: m.id, lat: m.lat, lon: m.lon, w: m.sites.length, kind: 'hub', metro: m }));
  schematize(nodes, 2.0);
  const edges = [];
  for (const r of TYPE) {
    const seq = [];
    for (const s of r.all) if (seq[seq.length - 1] !== S[s].metro) seq.push(S[s].metro);
    if (seq.length > 1 && seq[0] === seq[seq.length - 1]) seq.pop();
    for (const [a, b] of pairsOf(seq)) edges.push({ a, b, ring: r.id });
  }
  return finish({ kind: 'world', nodes, edges, stubs: [] });
}

function buildMetro(mid) {
  const m = M[mid];
  // Sites that share a spot (same airport, same city, same pier) are one station.
  const nodeOf = {};
  const nodes = [];
  for (const slug of m.sites) {
    const sp = S[slug].spot && SPOTS[S[slug].spot];
    if (sp) {
      nodeOf[slug] = sp.id;
      if (!nodes.some((n) => n.id === sp.id)) {
        const sites = sp.sites.map((x) => S[x]);
        nodes.push({ id: sp.id, lat: sp.lat, lon: sp.lon, w: 3 + sites.length, kind: 'site', site: sites[0], sites, spot: sp });
      }
    } else {
      nodeOf[slug] = slug;
      nodes.push({ id: slug, lat: S[slug].place.lat, lon: S[slug].place.lon, w: typeLinesOf(S[slug]).length, kind: 'site', site: S[slug], sites: [S[slug]] });
    }
  }
  schematize(nodes, 2.3);
  const inside = new Set(m.sites);
  const edges = [], stubs = [];
  for (const r of DATA.rings) {
    if (r.kind === 'loop' && r.metro !== mid) continue;
    for (const [a, b] of pairsOf(r.all)) {
      const ia = inside.has(a), ib = inside.has(b);
      if (ia && ib) { if (nodeOf[a] !== nodeOf[b]) edges.push({ a: nodeOf[a], b: nodeOf[b], ring: r.id }); }
      else if (ia || ib) {
        const from = nodeOf[ia ? a : b], to = ia ? b : a;
        if (!stubs.some((s) => s.node === from && s.ring === r.id && S[s.to].metro === S[to].metro)) stubs.push({ node: from, ring: r.id, to });
      }
    }
  }
  return finish({ kind: 'metro', metro: mid, nodes, edges, stubs, nodeOf });
}

function finish(L) {
  L.byId = Object.fromEntries(L.nodes.map((n) => [n.id, n]));
  // Parallel lines between the same two stations sit side by side.
  const groups = {};
  for (const e of L.edges) {
    if (R[e.ring].kind === 'loop') continue;
    const key = e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`;
    (groups[key] ||= new Set()).add(e.ring);
  }
  for (const e of L.edges) {
    const key = e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`;
    if (R[e.ring].kind === 'loop') { e.slot = 0; continue; }
    const rings = [...groups[key]].sort((x, y) => RING_ORDER[x] - RING_ORDER[y]);
    e.slot = rings.indexOf(e.ring) - (rings.length - 1) / 2;
  }
  // Drop exact duplicates (same pair, same ring), e.g. a 2-stop line.
  const seen = new Set();
  L.edges = L.edges.filter((e) => {
    const k = `${e.a < e.b ? e.a + '|' + e.b : e.b + '|' + e.a}|${e.ring}`;
    return !seen.has(k) && seen.add(k);
  });
  return L;
}

// ---- geometry -------------------------------------------------------------------
const scr = (nd) => [nd.gx * UNIT * view.k + view.x, nd.gy * UNIT * view.k + view.y];

function octi(A, B) {
  const dx = B[0] - A[0], dy = B[1] - A[1], ax = Math.abs(dx), ay = Math.abs(dy), sx = Math.sign(dx), sy = Math.sign(dy);
  if (ax < 0.01 || ay < 0.01 || Math.abs(ax - ay) < 0.01) return [A, B];
  if (ax > ay) { const h = (ax - ay) / 2; return [A, [A[0] + sx * h, A[1]], [A[0] + sx * (h + ay), B[1]], B]; }
  const h = (ay - ax) / 2;
  return [A, [A[0], A[1] + sy * h], [B[0], A[1] + sy * (h + ax)], B];
}

function offsetPoly(pts, d) {
  if (!d) return pts;
  const nrm = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; };
  return pts.map((c, i) => {
    const n1 = i > 0 ? nrm(pts[i - 1], c) : null, n2 = i < pts.length - 1 ? nrm(c, pts[i + 1]) : null;
    if (n1 && n2) {
      const mx = n1[0] + n2[0], my = n1[1] + n2[1], ml = Math.hypot(mx, my) || 1;
      const ux = mx / ml, uy = my / ml, cos = ux * n1[0] + uy * n1[1] || 1;
      return [c[0] + (ux * d) / cos, c[1] + (uy * d) / cos];
    }
    const nn = n1 || n2;
    return [c[0] + nn[0] * d, c[1] + nn[1] * d];
  });
}

function rounded(pts, r) {
  let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], c = pts[i], n = pts[i + 1];
    const l1 = Math.hypot(c[0] - p[0], c[1] - p[1]), l2 = Math.hypot(n[0] - c[0], n[1] - c[1]);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const a = [c[0] + ((p[0] - c[0]) * rr) / l1, c[1] + ((p[1] - c[1]) * rr) / l1];
    const b = [c[0] + ((n[0] - c[0]) * rr) / l2, c[1] + ((n[1] - c[1]) * rr) / l2];
    d += `L${f1(a[0])} ${f1(a[1])}Q${f1(c[0])} ${f1(c[1])} ${f1(b[0])} ${f1(b[1])}`;
  }
  const z = pts[pts.length - 1];
  return d + `L${f1(z[0])} ${f1(z[1])}`;
}

const measure = (() => {
  const ctx = document.createElement('canvas').getContext('2d');
  const cache = new Map();
  return (text, font) => {
    const k = font + text;
    if (!cache.has(k)) { ctx.font = font; cache.set(k, ctx.measureText(text).width); }
    return cache.get(k);
  };
})();

// ---- render -------------------------------------------------------------------------
function stationInfo(nd) {
  if (nd.kind === 'hub') {
    const m = nd.metro;
    const r = 5 + Math.sqrt(m.sites.length) * 1.7;
    const lines = new Set(m.sites.flatMap((s) => typeLinesOf(S[s])));
    return { r, lines: [...lines], label: m.name, count: m.sites.length };
  }
  if (nd.spot) {
    const lines = [...new Set(nd.sites.flatMap((s) => s.lines))].sort((a, b) => RING_ORDER[a] - RING_ORDER[b]);
    const type = lines.filter((l) => R[l].kind === 'type');
    return { r: 7 + Math.min(4, Math.sqrt(nd.sites.length)), lines, type, label: nd.spot.name, count: nd.sites.length, shared: true };
  }
  const tl = typeLinesOf(nd.site);
  return { r: tl.length >= 2 ? 7 : 5.5, lines: nd.site.lines, type: tl, label: nd.site.title };
}

function render() {
  if (!layout) return;
  const W = innerWidth, H = innerHeight;
  const world = layout.kind === 'world';
  const lw = world ? 6.5 : 5.5;
  const gap = lw + 1.5;
  const hl = state.line;
  const selNode = state.sel ? nodeFor(state.sel) : null;
  const out = [];

  // Edges: dimmed first, loop casing, loop core, then type lines.
  const edges = [...layout.edges].sort((a, b) => (hl ? (a.ring === hl) - (b.ring === hl) : 0) || (R[b.ring].kind === 'loop') - (R[a.ring].kind === 'loop'));
  for (const e of edges) {
    const [A, B] = e.a < e.b ? [layout.byId[e.a], layout.byId[e.b]] : [layout.byId[e.b], layout.byId[e.a]];
    const pts = offsetPoly(octi(scr(A), scr(B)), e.slot * gap);
    const d = rounded(pts, 14);
    const ring = R[e.ring];
    const dim = hl && e.ring !== hl ? ' dim' : '';
    if (ring.kind === 'loop' && hl === ring.id) {
      out.push(`<path class="edge loop-case" d="${d}" stroke-width="${lw + 2.5}"/><path class="edge loop-core" d="${d}" stroke-width="${lw - 2.5}"/>`);
    } else if (ring.kind === 'loop') {
      out.push(`<path class="edge loop-hair${hl ? ' dim' : ''}" d="${d}" stroke-width="1.4"/>`);
    } else out.push(`<path class="edge${dim}" d="${d}" stroke="${ring.color}" stroke-width="${lw}"/>`);
  }

  // Stubs: lines that continue to another metro.
  const stubCount = {};
  const labelled = new Set();
  const stubBoxes = [];
  for (const st of layout.stubs) {
    const nd = layout.byId[st.node];
    const [x, y] = scr(nd);
    const tm = M[S[st.to].metro];
    const [mx, my] = merc(tm.lat, tm.lon), [hx, hy] = merc(nd.lat, nd.lon);
    const ang = Math.round(Math.atan2(my - hy, mx - hx) / (Math.PI / 4)) * (Math.PI / 4);
    const key = `${st.node}|${ang}`;
    const i = (stubCount[key] = (stubCount[key] ?? -1) + 1);
    const len = 34 + i * 22;
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const ex = x + ux * len, ey = y + uy * len;
    const ring = R[st.ring];
    const dim = hl && st.ring !== hl ? ' dim' : '';
    const anchor = ux > 0.3 ? 'start' : ux < -0.3 ? 'end' : 'middle';
    const tx = ex + ux * 8, ty = ey + uy * 8 + (Math.abs(uy) > 0.3 ? (uy > 0 ? 10 : -2) : 4);
    out.push(`<g class="stub${dim}" data-to="${esc(st.to)}"><path class="edge" d="M${f1(x)} ${f1(y)}L${f1(ex)} ${f1(ey)}" stroke="${ring.kind === 'loop' ? '#1b1d22' : ring.color}" stroke-width="${lw}" stroke-dasharray="2 7"/>` +
      (labelled.has(tm.id) && !(hl && st.ring === hl) ? '' : `<text x="${f1(tx)}" y="${f1(ty)}" text-anchor="${anchor}">to ${esc(tm.name)}</text>`) + '</g>');
    if (!labelled.has(tm.id) || (hl && st.ring === hl)) {
      const w = measure(`TO ${tm.name.toUpperCase()}`, '600 11px Overpass') * 1.08 + 4;
      const lx = anchor === 'start' ? tx : anchor === 'end' ? tx - w : tx - w / 2;
      stubBoxes.push([lx - 2, ty - 11, lx + w + 2, ty + 3]);
    }
    labelled.add(tm.id);
  }

  // Stations.
  const info = new Map(layout.nodes.map((nd) => [nd.id, stationInfo(nd)]));
  const onHl = (nd) => !hl || info.get(nd.id).lines.includes(hl) || (nd.kind === 'hub' && R[hl]?.kind === 'loop' && R[hl].metro === nd.id);
  for (const nd of layout.nodes) {
    const [x, y] = scr(nd);
    if (x < -60 || y < -60 || x > W + 60 || y > H + 60) continue;
    const inf = info.get(nd.id);
    const dim = onHl(nd) ? '' : ' dim';
    const sel = nd.id === selNode;
    const color = hl && inf.lines.includes(hl) ? R[hl].color : R[inf.type?.[0] || inf.lines[0]]?.color || '#1b1d22';
    let g = `<g class="station${dim}" data-id="${esc(nd.id)}"><circle cx="${f1(x)}" cy="${f1(y)}" r="${inf.r + 9}" fill="transparent"/>`;
    if (sel) g += `<circle class="halo" cx="${f1(x)}" cy="${f1(y)}" r="${inf.r + 6}" stroke="${hl ? R[hl].color : '#1b1d22'}"/>`;
    // Dormant: dashed. Imagined: dotted, like a planned station on a transit map.
    const dashed = nd.kind === 'site' && nd.sites.every((s) => s.status === 'dormant') ? ' stroke-dasharray="3 3"'
      : (nd.kind === 'site' && nd.sites.every((s) => s.fidelity === 'imagined')) || (nd.kind === 'hub' && nd.metro.imagined) ? ' stroke-dasharray="0.5 3" stroke-linecap="round"' : '';
    if (nd.kind === 'hub') {
      g += `<circle class="dot" cx="${f1(x)}" cy="${f1(y)}" r="${f1(inf.r)}" fill="#fff" stroke="#1b1d22" stroke-width="${nd.metro.loop ? 5 : 3.5}"${dashed}/>`;
      if (nd.metro.loop) g += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(inf.r - 6)}" fill="none" stroke="#1b1d22" stroke-width="1.5"/>`;
    } else if (inf.shared) {
      g += `<circle class="dot" cx="${f1(x)}" cy="${f1(y)}" r="${f1(inf.r)}" fill="#fff" stroke="${inf.type.length >= 2 ? '#1b1d22' : color}" stroke-width="3.5"${dashed}/>`;
      g += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(inf.r - 4.5)}" fill="${inf.type.length >= 2 ? '#1b1d22' : color}"/>`;
    } else if (inf.type.length >= 2) {
      g += `<circle class="dot" cx="${f1(x)}" cy="${f1(y)}" r="${inf.r}" fill="#fff" stroke="#1b1d22" stroke-width="3"${dashed}/>`;
    } else {
      g += `<circle class="dot" cx="${f1(x)}" cy="${f1(y)}" r="${inf.r}" fill="#fff" stroke="${color}" stroke-width="3.5"${dashed}/>`;
    }
    out.push(g + '</g>');
  }

  // Labels: greedy placement, most important first; anything that doesn't fit waits for zoom.
  const boxes = [...stubBoxes];
  for (const nd of layout.nodes) { const [x, y] = scr(nd), r = info.get(nd.id).r + 2; boxes.push([x - r, y - r, x + r, y + r]); }
  const hit = (b) => b[0] < 4 || b[1] < 64 || b[2] > W - 4 || b[3] > H - 4 || boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  const prio = (nd) => (nd.id === selNode ? 1e6 : 0) + (nd.id === state.hover ? 5e5 : 0) + (onHl(nd) ? 1e4 : 0) +
    (nd.kind === 'hub' ? nd.metro.sites.length * 10 : info.get(nd.id).type.length * 10 + (nd.spot ? 25 : 0));
  const ordered = [...layout.nodes].sort((a, b) => prio(b) - prio(a) || a.id.localeCompare(b.id));
  for (const nd of ordered) {
    const inf = info.get(nd.id);
    const [x, y] = scr(nd);
    if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
    const must = nd.id === selNode || nd.id === state.hover;
    if (!onHl(nd) && !must) continue;
    const fs = nd.kind === 'hub' ? 15 : 12.5;
    const font = `${nd.kind === 'hub' ? 800 : 700} ${fs}px Overpass`;
    const countTxt = inf.count > 1 ? `  ${inf.count}` : '';
    const w = measure(inf.label, font) + (countTxt ? measure(countTxt, `500 ${fs - 2}px "Overpass Mono"`) : 0);
    const h = fs * 1.05, r = inf.r + 5;
    const cands = [
      [x + r, y - h / 2], [x - r - w, y - h / 2], [x - w / 2, y - r - h], [x - w / 2, y + r],
      [x + r - 3, y - r - h + 3], [x + r - 3, y + r - 3], [x - r - w + 3, y - r - h + 3], [x - r - w + 3, y + r - 3],
    ];
    let pos = cands.find(([lx, ly]) => !hit([lx - 2, ly - 1, lx + w + 2, ly + h + 1]));
    if (!pos && must) pos = cands[0];
    if (!pos) continue;
    boxes.push([pos[0] - 2, pos[1] - 1, pos[0] + w + 2, pos[1] + h + 1]);
    out.push(`<text class="lbl${nd.kind === 'hub' ? ' hub' : ''}${nd.id === selNode ? ' sel' : ''}" x="${f1(pos[0])}" y="${f1(pos[1] + fs * 0.82)}" font-size="${fs}">${esc(inf.label)}` +
      (countTxt ? `<tspan class="count" font-size="${fs - 2}">${countTxt}</tspan>` : '') + '</text>');
  }

  svg.innerHTML = out.join('');
}

let raf = 0;
const requestRender = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); };

// ---- view: fit, pan, zoom, animate ---------------------------------------------------
const mobile = () => innerWidth < 820;
function insets() {
  return mobile() ? { l: 24, r: 24, t: 110, b: state.sel ? innerHeight * 0.55 : 180 } : { l: 270, r: state.sel ? 420 : 90, t: 100, b: 130 };
}

function fitView() {
  const ns = layout.nodes;
  const gx = ns.map((n) => n.gx), gy = ns.map((n) => n.gy);
  const minx = Math.min(...gx), maxx = Math.max(...gx), miny = Math.min(...gy), maxy = Math.max(...gy);
  const ins = insets();
  const aw = innerWidth - ins.l - ins.r, ah = innerHeight - ins.t - ins.b;
  const bw = (maxx - minx) * UNIT, bh = (maxy - miny) * UNIT;
  const k = ns.length < 2 ? 1 : Math.max(0.15, Math.min(3, aw / (bw || 1), ah / (bh || 1)));
  fitK = k;
  return { k, x: ins.l + (aw - bw * k) / 2 - minx * UNIT * k, y: ins.t + (ah - bh * k) / 2 - miny * UNIT * k };
}

let anim = null;
function animateTo(to, dur = 650) {
  if (reduceMotion || !dur) { view = to; requestRender(); return; }
  const from = { ...view }, t0 = performance.now();
  anim = (now) => {
    const t = Math.min(1, (now - t0) / dur), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const k = from.k * Math.pow(to.k / from.k, e);
    // Interpolate the world point under the screen centre so zoom and pan feel like one move.
    view = { k, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
    render();
    if (t < 1) requestAnimationFrame(anim); else anim = null;
  };
  requestAnimationFrame(anim);
}
const stopAnim = () => { anim = null; };

function centerOn(id, k = view.k) {
  const nd = layout.byId[id];
  if (!nd) return;
  const ins = insets();
  const cx = ins.l + (innerWidth - ins.l - ins.r) / 2, cy = ins.t + (innerHeight - ins.t - ins.b) / 2;
  animateTo({ k, x: cx - nd.gx * UNIT * k, y: cy - nd.gy * UNIT * k });
}

function zoomAt(cx, cy, f) {
  const k = Math.max(fitK * 0.5, Math.min(fitK * 10, view.k * f));
  view = { k, x: cx - (cx - view.x) * (k / view.k), y: cy - (cy - view.y) * (k / view.k) };
  requestRender();
}

const pointers = new Map();
let drag = null;
svg.addEventListener('pointerdown', (e) => {
  stopAnim();
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
});
addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)[1];
    const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]), d1 = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (d0 > 0) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d1 / d0);
    if (drag) drag.moved = true;
    return;
  }
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  if (!drag.moved) { drag.moved = true; svg.classList.add('dragging'); try { svg.setPointerCapture(e.pointerId); } catch {} }
  view.x = drag.vx + dx;
  view.y = drag.vy + dy;
  requestRender();
});
const endPointer = (e) => {
  pointers.delete(e.pointerId);
  if (pointers.size === 0) { setTimeout(() => (drag = null)); svg.classList.remove('dragging'); }
};
addEventListener('pointerup', endPointer);
addEventListener('pointercancel', endPointer);
svg.addEventListener('wheel', (e) => { e.preventDefault(); stopAnim(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018))); }, { passive: false });

document.querySelector('.zoom').addEventListener('click', (e) => {
  const z = e.target.closest('button')?.dataset.zoom;
  if (z === 'fit') return animateTo(fitView());
  const ins = insets();
  const cx = ins.l + (innerWidth - ins.l - ins.r) / 2, cy = ins.t + (innerHeight - ins.t - ins.b) / 2;
  const k = Math.max(fitK * 0.5, Math.min(fitK * 10, view.k * (z === 'in' ? 1.6 : 1 / 1.6)));
  animateTo({ k, x: cx - (cx - view.x) * (k / view.k), y: cy - (cy - view.y) * (k / view.k) }, 300);
});

addEventListener('resize', () => { if (layout) { view = fitView(); requestRender(); } });

// ---- levels, selection, riding --------------------------------------------------------
function setLevel(metro, { focus = null } = {}) {
  const from = layout && focus ? layout.byId[layout.kind === 'world' ? metro : nodeFor(focus)] : null;
  state.metro = metro;
  if (state.line && R[state.line].kind === 'loop' && R[state.line].metro !== metro) state.line = null;
  layout = metro ? buildMetro(metro) : buildWorld();
  view = fitView();
  if (from) svg.style.setProperty('--ox', `${f1(from.gx)}px`);
  svg.classList.remove('entering');
  void svg.getBoundingClientRect();
  if (!reduceMotion) svg.classList.add('entering');
  render();
  renderChrome();
}
svg.addEventListener('animationend', () => svg.classList.remove('entering'));

function select(slug, { ride = false } = {}) {
  state.sel = slug;
  if (slug) {
    const target = metroView(slug);
    if (target !== state.metro) setLevel(target, { focus: slug });
    if (state.line && !S[slug].lines.includes(state.line)) state.line = null;
    if (ride || layout.kind === 'metro') centerOn(nodeFor(slug), Math.max(view.k, ride ? fitK * 1.6 : view.k));
    else centerOn(nodeFor(slug));
  }
  renderChrome();
  requestRender();
}

function currentLine() {
  if (state.line) return state.line;
  if (state.sel) return typeLinesOf(S[state.sel])[0] || S[state.sel].lines[0];
  return null;
}

function neighbours(line, slug) {
  const list = R[line].members;
  if (!list.length) return [null, null];
  const i = list.indexOf(slug);
  if (i < 0) return [list[list.length - 1], list[0]];
  if (list.length === 1) return [null, null];
  return [list[(i - 1 + list.length) % list.length], list[(i + 1) % list.length]];
}

function hop(dir) {
  const line = currentLine();
  if (!line) return;
  const [p, n] = neighbours(line, state.sel);
  const target = dir > 0 ? n : p;
  if (!target) return;
  state.line = line;
  select(target, { ride: true });
}

function setLine(id) {
  state.line = state.line === id ? null : id;
  if (state.line && R[state.line].kind === 'loop' && state.metro !== R[state.line].metro) setLevel(R[state.line].metro);
  if (state.sel && state.line && !S[state.sel].lines.includes(state.line)) state.sel = null;
  renderChrome();
  requestRender();
}

// ---- chrome: crumbs, legend, sign, postcard -------------------------------------------
function renderChrome() {
  const line = currentLine();
  document.documentElement.style.setProperty('--accent', line ? R[line].color : '#1b1d22');

  const m = state.metro && M[state.metro];
  $('.crumbs').innerHTML = m
    ? `<button type="button" data-crumb="world">World</button><span class="sep">›</span><b>${esc(m.name)}</b>`
    : `<b>World</b><span class="sep">·</span><span>${DATA.sites.length} places on ${TYPE.length} lines</span>`;

  const inView = (r) => (m ? r.all.filter((s) => S[s].metro === m.id).length : r.all.length);
  const rows = TYPE.map((r) => ({ r, n: inView(r) }));
  const loop = m && m.loop ? R[m.loop] : null;
  $('#legend').innerHTML = rows.map(({ r, n }) =>
    `<li><button type="button" data-line="${r.id}" aria-pressed="${state.line === r.id}" class="${n ? '' : 'off'}"><span class="swatch" style="--c:${r.color}"></span>${esc(r.name)}<span class="n">${n}</span></button></li>`).join('') +
    (loop ? `<li class="divider"></li><li><button type="button" data-line="${loop.id}" aria-pressed="${state.line === loop.id}"><span class="swatch loop"></span>${esc(loop.short)}<span class="n">${loop.all.length}</span></button></li>` : '');

  // The station sign.
  const sign = $('#sign');
  const [prevB, nextB] = [$('.sign-hop.prev', sign), $('.sign-hop.next', sign)];
  if (!line) {
    $('.sign-line span', sign).textContent = 'Pick a line or a station';
    $('.stop', prevB).textContent = $('.stop', nextB).textContent = '—';
    prevB.disabled = nextB.disabled = true;
  } else {
    const r = R[line];
    const [p, n] = neighbours(line, state.sel);
    $('.sign-line span', sign).textContent = `${r.kind === 'loop' ? r.short : r.name + ' Line'} · ${r.members.length} stops`;
    const leaves = (x) => state.sel && x && S[x].metro !== S[state.sel].metro;
    $('.dir', prevB).textContent = leaves(p) ? `◀ Previous · ${M[S[p].metro].name}` : '◀ Previous';
    $('.dir', nextB).textContent = leaves(n) ? `Next stop · ${M[S[n].metro].name} ▶` : 'Next stop ▶';
    $('.stop', prevB).textContent = p ? S[p].title : '—';
    $('.stop', nextB).textContent = n ? S[n].title : '—';
    prevB.disabled = !p;
    nextB.disabled = !n;
  }
  renderPostcard();
  syncUrl();
}

function renderPostcard() {
  const pc = $('#postcard');
  if (!state.sel) { pc.hidden = true; return; }
  const s = S[state.sel];
  const line = currentLine();
  const c = R[line]?.kind === 'type' ? R[line].color : R[typeLinesOf(s)[0]].color;
  pc.style.setProperty('--c', c);
  pc.hidden = false;
  pc.style.animation = 'none'; void pc.offsetWidth; pc.style.animation = '';
  const img = $('.pc-front img', pc);
  if (s.thumb) img.src = s.thumb; else img.removeAttribute('src');
  $('.pc-front', pc).href = s.url;
  const yr = (y) => (/BC$/.test(y) ? y.replace(/BC$/, ' BC') : +y < 1000 ? `AD ${y}` : y);
  $('.pc-greet strong', pc).textContent = /^\d/.test(s.era || '') ? `${s.place.name}, ${s.era.split('-').map(yr).join('–')}` : s.place.name;
  const metroName = M[s.metro].name.toUpperCase();
  $('.stamp-ring', pc).textContent = `GEORINGS · ${metroName} · `.repeat(3).slice(0, 52);
  $('.stamp-num', pc).textContent = `No. ${s.number}`;
  $('.stamp-date', pc).textContent = new Date(s.added + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
  $('.pc-lines', pc).innerHTML = s.lines.map((id) => {
    const r = R[id];
    return `<li><button type="button" data-line="${id}"><i class="${r.kind === 'loop' ? 'loop' : ''}" style="--c:${r.color}"></i>${esc(r.kind === 'loop' ? r.short : r.name)}</button></li>`;
  }).join('');
  $('.pc-title', pc).textContent = s.title;
  $('.pc-place', pc).textContent = [s.place.name, s.place.region, s.place.country].filter(Boolean).join(', ');
  $('.pc-desc', pc).innerHTML = esc(s.description) + (s.status === 'dormant' ? '<span class="warn">Looks offline lately, so rides skip it for now.</span>' : '');
  $('.pc-by', pc).innerHTML = `by ${s.author.url ? `<a href="${esc(s.author.url)}" target="_blank" rel="noopener">${esc(s.author.name)}</a>` : esc(s.author.name)}`;
  $('.pc-visit', pc).href = s.url;
  $('.pc-station', pc).href = `/${s.address}/`;
  const sp = s.spot && SPOTS[s.spot];
  const here = $('.pc-here', pc);
  here.hidden = !sp;
  if (sp) {
    const eras = new Set(sp.sites.map((x) => S[x].era));
    const yr = (x) => (/^\d/.test(S[x].era) ? +S[x].era.slice(0, 4) : S[x].era === 'live' ? 1e5 : 9e4);
    const list = eras.size > 1 ? [...sp.sites].sort((a, b) => yr(a) - yr(b)) : sp.sites;
    $('h3', here).textContent = eras.size > 1 ? `${sp.name} through time` : `${sp.sites.length} sites at ${sp.name}`;
    $('ul', here).innerHTML = list.map((x) => `<li><button type="button" data-pick="${esc(x)}" aria-current="${x === s.slug}"><span>${eras.size > 1 ? `<b class="yr">${esc(S[x].era === 'live' ? 'Live' : S[x].era === 'present' ? 'Today' : S[x].era.replace('-', '–'))}</b>` : ''}${esc(S[x].title)}</span><small>${esc(S[x].author.name)}</small></button></li>`).join('');
  }
}

function syncUrl() {
  const q = new URLSearchParams();
  if (state.metro && !(state.sel && metroView(state.sel) === state.metro)) q.set('m', state.metro);
  if (state.line) q.set('line', state.line);
  const qs = q.toString();
  history.replaceState(null, '', `${location.pathname}${qs ? '?' + qs : ''}${state.sel ? '#' + state.sel : ''}`);
}

// ---- events --------------------------------------------------------------------------------
svg.addEventListener('click', (e) => {
  if (drag?.moved) return;
  const st = e.target.closest('.station');
  const stub = e.target.closest('.stub');
  if (st) {
    const id = st.dataset.id;
    if (layout.kind === 'world') {
      const m = M[id];
      if (m.sites.length >= 2) { state.sel = null; setLevel(id, { focus: m.sites[0] }); }
      else select(m.sites[0]);
    } else {
      const nd = layout.byId[id];
      if (nd.spot) {
        const here = nd.sites.map((s) => s.slug);
        const pick = here.includes(state.sel) ? state.sel : (state.line && here.find((s) => S[s].lines.includes(state.line))) || here[0];
        select(pick);
      } else select(id);
    }
  } else if (stub) {
    select(stub.dataset.to, { ride: true });
  }
});
svg.addEventListener('pointerover', (e) => {
  const id = e.target.closest('.station')?.dataset.id || null;
  if (id !== state.hover) { state.hover = id; requestRender(); }
});
svg.addEventListener('pointerleave', () => { state.hover = null; requestRender(); });

$('.crumbs').addEventListener('click', (e) => { if (e.target.closest('[data-crumb]')) { state.sel = null; setLevel(null); } });
$('#legend').addEventListener('click', (e) => { const b = e.target.closest('[data-line]'); if (b) setLine(b.dataset.line); });
$('#postcard').addEventListener('click', (e) => {
  const b = e.target.closest('[data-line]');
  if (b) { state.line = b.dataset.line; renderChrome(); requestRender(); }
  if (e.target.closest('.pc-close')) select(null);
  const p = e.target.closest('[data-pick]');
  if (p && p.dataset.pick !== state.sel) select(p.dataset.pick);
});
$('#sign').addEventListener('click', (e) => { const b = e.target.closest('[data-hop]'); if (b && !b.disabled) hop(b.dataset.hop === 'next' ? 1 : -1); });

addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowRight') hop(1);
  else if (e.key === 'ArrowLeft') hop(-1);
  else if (e.key === 'Escape') {
    if (state.sel) select(null);
    else if (state.line) setLine(state.line);
    else if (state.metro) setLevel(null);
  }
});

// ---- start -------------------------------------------------------------------------------
if (DATA.demo) $('#demo').hidden = false;
{
  const q = new URLSearchParams(location.search);
  const hash = decodeURIComponent(location.hash.slice(1));
  if (R[q.get('line')]) state.line = q.get('line');
  let metro = M[q.get('m')] ? q.get('m') : null;
  if (state.line && R[state.line].kind === 'loop') metro = R[state.line].metro;
  if (S[hash]) { state.sel = hash; metro = metroView(hash); }
  setLevel(metro);
  if (state.sel) centerOn(nodeFor(state.sel), view.k);
}
document.fonts?.ready.then(() => requestRender());
