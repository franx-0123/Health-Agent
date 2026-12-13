import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

function stripFrontmatter(text) {
  const m = String(text || '').match(/^---\n([\s\S]*?)\n---\n?/);
  return { fm: m ? m[1] : '', body: m ? String(text).slice(m[0].length) : String(text || '') };
}

function fmGet(fm, key) {
  const m = fm.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  return m ? m[1].trim() : '';
}

function listFromFm(fm, key) {
  return fmGet(fm, key)
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((s) => s.trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
}

export function safeJoin(root, rel) {
  const abs = path.resolve(root, rel);
  const rootAbs = path.resolve(root);
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) throw new Error(`path escapes KB root: ${rel}`);
  return abs;
}

/**
 * Jwiki read client. Serving process only uses query/read/status/verify.
 * No add/apply/review methods are exposed here; those belong to worker-ingest.
 */
export class JwikiClient {
  constructor(config) {
    this.config = config;
    this.root = path.resolve(config.kbRoot);
    this._manifest = null;
  }

  async _cli(args, timeout = 20000) {
    const env = { ...process.env };
    if (this.config.retrievalV2) env.JWIKI_RETRIEVAL_V2 = '1';
    const { stdout } = await run(process.execPath, [this.config.jwikiBin, ...args], {
      cwd: this.root,
      env,
      timeout,
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  }

  async query(question, { k = 20, includePrivate = false, rawOnly = false } = {}) {
    if (this.config.jwikiMode === 'http') {
      const r = await fetch(`${this.config.jwikiHttp}/query`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.config.jwikiToken ? { 'x-kb-token': this.config.jwikiToken } : {}),
        },
        body: JSON.stringify({ q: question, k, include_private: Boolean(includePrivate), raw_only: Boolean(rawOnly) }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`Jwiki /query HTTP ${r.status}`);
      return r.json();
    }
    const args = ['query', this.root, question, '--k', String(k)];
    if (includePrivate) args.push('--include-private');
    if (rawOnly) args.push('--raw-only');
    const out = await this._cli(args, 20000);
    return JSON.parse(out);
  }

  async status() {
    const out = await this._cli(['status', this.root], 15000);
    return JSON.parse(out);
  }

  async verify() {
    try {
      const out = await this._cli(['verify', this.root], 30000);
      return { pass: true, raw: out };
    } catch (e) {
      return { pass: false, raw: `${e.stdout || ''}${e.stderr || ''}`.trim() };
    }
  }

  manifest() {
    if (this._manifest) return this._manifest;
    const p = path.join(this.root, 'manifest.json');
    this._manifest = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : { items: [] };
    return this._manifest;
  }

  pageFile(page) {
    if (!page || !page.file) throw new Error('page.file missing');
    return safeJoin(this.root, page.file);
  }

  readPage(page) {
    const file = this.pageFile(page);
    const text = fs.readFileSync(file, 'utf8');
    const { fm, body } = stripFrontmatter(text);
    return {
      text,
      body,
      fm,
      sources: listFromFm(fm, 'sources').flatMap((s) => (s.match(/[A-Z]\d{3}/g) || [])),
      title: fmGet(fm, 'title').replace(/^"|"$/g, '') || page.title || page.id,
      type: fmGet(fm, 'type') || '',
      updated: fmGet(fm, 'updated') || fmGet(fm, 'lastMerged') || '',
    };
  }

  readRaw(id) {
    const item = (this.manifest().items || []).find((x) => x.id === id || x.q === id);
    if (!item) return null;
    const rel = item.file || item.path;
    if (!rel) return null;
    const text = fs.readFileSync(safeJoin(this.root, rel), 'utf8');
    return stripFrontmatter(text).body;
  }
}
