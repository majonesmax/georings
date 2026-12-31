// File-system helpers for the build scripts. The rules themselves live in model.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// GEORINGS_DATA points at another checkout's data (sites/, data/closed.json), e.g. the local dev repo.
export const SITES_DIR = path.join(process.env.GEORINGS_DATA || ROOT, 'sites');
export const THUMBS_DIR = path.join(ROOT, 'thumbs');
export const HEALTH_FILE = path.join(ROOT, 'data', 'health.json');

export const readJSON = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
export const writeJSON = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n');

export const loadConfig = () => readJSON(path.join(ROOT, 'georings.config.json'));
export const loadRings = () => readJSON(path.join(ROOT, 'rings.json')).rings;
export const loadMetros = () => readJSON(path.join(ROOT, 'metros.json')).metros;

export function loadSites(dir = SITES_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ ...readJSON(path.join(dir, f)), slug: f.slice(0, -5) }));
}

export function loadHealth() {
  try {
    return readJSON(HEALTH_FILE);
  } catch {
    return {};
  }
}

export * from './model.mjs';

/** Closed stations (data/closed.json): numbers that are never reused, and addresses that redirect. */
export const CLOSED_FILE = path.join(process.env.GEORINGS_DATA || ROOT, 'data', 'closed.json');
export function loadClosed() {
  try {
    return readJSON(CLOSED_FILE).closed || [];
  } catch {
    return [];
  }
}
