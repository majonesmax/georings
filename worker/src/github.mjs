// The slice of GitHub's REST API the registry needs: read the branch, commit files with a
// compare-and-swap on the branch ref, open review PRs and issues. `fetch` is injectable so
// tests (and local dev) can point it at a fake.
import { untarGz } from './tar.mjs';

export class Conflict extends Error {}

const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), (c) => c.charCodeAt(0)));

const BOT = { name: 'georings-bot', email: '41898282+github-actions[bot]@users.noreply.github.com' };

export class GitHub {
  constructor({ api = 'https://api.github.com', repo, branch = 'main', token, fetch: f = (...a) => fetch(...a) }) {
    this.api = api.replace(/\/$/, '');
    this.repo = repo;
    this.branch = branch;
    this.token = token;
    this.fetch = f;
  }

  async req(method, path, body, { ok = [200, 201] } = {}) {
    const res = await this.fetch(`${this.api}/repos/${this.repo}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'georings-registry',
        ...(this.token && { authorization: `Bearer ${this.token}` }),
        ...(body && { 'content-type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    });
    if (!ok.includes(res.status)) {
      const text = await res.text().catch(() => '');
      const err = new Error(`GitHub ${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  /** The branch's current commit and its tree. */
  async head() {
    const ref = await this.req('GET', `/git/ref/heads/${this.branch}`);
    const commit = await this.req('GET', `/git/commits/${ref.object.sha}`);
    return { commit: ref.object.sha, tree: commit.tree.sha };
  }

  async tree(sha) {
    const t = await this.req('GET', `/git/trees/${sha}?recursive=1`);
    if (t.truncated) throw new Error('repo tree too large for one listing');
    return t.tree;
  }

  async blob(sha) {
    const b = await this.req('GET', `/git/blobs/${sha}`);
    return b.encoding === 'base64' ? b64decode(b.content) : b.content;
  }

  /** The whole repo at a commit, as path -> bytes (paths without GitHub's top folder). */
  async tarball(sha) {
    const res = await this.fetch(`${this.api}/repos/${this.repo}/tarball/${sha}`, {
      headers: { 'user-agent': 'georings-registry', ...(this.token && { authorization: `Bearer ${this.token}` }) },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`GitHub tarball → ${res.status}`);
    const raw = await untarGz(res.body);
    return new Map([...raw].map(([p, v]) => [p.replace(/^[^/]+\//, ''), v]));
  }

  /** A commit on top of `base` with the changes ([{path, content}], content null = delete). */
  async makeCommit({ base, baseTree, changes, message }) {
    const tree = await this.req('POST', '/git/trees', {
      base_tree: baseTree,
      tree: changes.map((c) => (c.content === null
        ? { path: c.path, mode: '100644', type: 'blob', sha: null }
        : { path: c.path, mode: '100644', type: 'blob', content: c.content })),
    });
    // Signed as the bot, not as the token's owner, so no one's name lands in the public history.
    const commit = await this.req('POST', '/git/commits', { message, tree: tree.sha, parents: [base], author: BOT, committer: BOT });
    return commit.sha;
  }

  /** Moves the branch to `sha` only if it is a fast-forward. Throws Conflict when someone got there first. */
  async advance(sha) {
    try {
      await this.req('PATCH', `/git/refs/heads/${this.branch}`, { sha, force: false });
    } catch (e) {
      if (e.status === 422 || e.status === 409) throw new Conflict('branch moved');
      throw e;
    }
  }

  async openPull({ branch, sha, title, body }) {
    await this.req('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha });
    const pr = await this.req('POST', '/pulls', { title, head: branch, base: this.branch, body });
    return { number: pr.number, url: pr.html_url };
  }

  async openIssue({ title, body, labels = [] }) {
    const issue = await this.req('POST', '/issues', { title, body, labels });
    return { number: issue.number, url: issue.html_url };
  }
}
