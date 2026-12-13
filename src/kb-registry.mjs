import { JwikiClient } from './jwiki-client.mjs';

/**
 * 多知识库只读注册表。每个库各自一个 JwikiClient，查询可指定单库或 all。
 * 页面带 kb_id / kb_name / page_key，答案层据此回读原文，避免跨库 id 冲突。
 */
export class KbRegistry {
  constructor(config) {
    const defs = Array.isArray(config.kbs) && config.kbs.length
      ? config.kbs
      : [{ id: config.primaryKbId || 'default', name: 'Jwiki 知识库', root: config.kbRoot, primary: true }];
    this.defs = defs.map((d) => ({
      id: String(d.id),
      name: String(d.name || d.id),
      root: String(d.root),
      primary: Boolean(d.primary),
      weakEvidence: Boolean(d.weakEvidence),
    }));
    this.primaryId = (this.defs.find((d) => d.primary) || this.defs[0]).id;
    this.clients = new Map(this.defs.map((d) => [d.id, new JwikiClient({ ...config, kbRoot: d.root })]));
  }

  describe() {
    return this.defs.map((d) => ({ id: d.id, name: d.name, primary: d.primary }));
  }

  client(id) {
    const c = this.clients.get(id);
    if (!c) throw new Error(`unknown kb: ${id}`);
    return c;
  }

  def(id) { return this.defs.find((d) => d.id === id) || null; }

  _scope(kb) {
    if (!kb || kb === 'primary') return [this.primaryId];
    if (kb === 'all') return this.defs.map((d) => d.id);
    if (!this.clients.has(kb)) throw new Error(`unknown kb: ${kb}`);
    return [kb];
  }

  async query(question, { kb = 'primary', k = 20, includePrivate = false, rawOnly = false } = {}) {
    const ids = this._scope(kb);
    const results = await Promise.all(ids.map(async (id) => {
      const def = this.def(id);
      const result = await this.client(id).query(question, { k, includePrivate, rawOnly });
      return { id, def, result };
    }));

    const annotated = results.map(({ id, def, result }) => ({
      ...result,
      kb_id: id,
      kb_name: def.name,
      pages: (result.pages || []).map((p) => ({
        ...p,
        kb_id: id,
        kb_name: def.name,
        page_key: `${id}:${p.id}`,
      })),
    }));

    if (annotated.length === 1) {
      const r = annotated[0];
      const weak = Boolean(this.def(r.kb_id)?.weakEvidence) && (r.pages || []).length > 0 && (Number(r.topScore) || 0) >= 8;
      return {
        ...r,
        sufficient: Boolean(r.sufficient) || weak,
        weak_evidence: !r.sufficient && weak,
        sufficientWhy: r.sufficient ? r.sufficientWhy : weak ? '弱证据库存在相关内容' : r.sufficientWhy,
        kb_scope: ids,
        by_kb: [{ id: r.kb_id, name: r.kb_name, sufficient: Boolean(r.sufficient), pages: (r.pages || []).length, topScore: Number(r.topScore) || 0 }],
      };
    }
    const eligible = annotated.filter((r) => r.sufficient || (Boolean(this.def(r.kb_id)?.weakEvidence) && (r.pages || []).length > 0 && (Number(r.topScore) || 0) >= 8));
    const pages = (eligible.length ? eligible : annotated).flatMap((r) => r.pages || [])
      .sort((a, b) => (Number(b.rankScore ?? b.score) || 0) - (Number(a.rankScore ?? a.score) || 0));
    const seen = new Set();
    const deduped = pages.filter((p) => (seen.has(p.page_key) ? false : (seen.add(p.page_key), true))).slice(0, k);
    const max = (key) => Math.max(0, ...annotated.map((r) => Number(r[key]) || 0));
    const sum = (key) => annotated.reduce((n, r) => n + (Number(r[key]) || 0), 0);
    const directSufficient = annotated.some((r) => Boolean(r.sufficient));
    const weakSufficient = annotated.some((r) => Boolean(this.def(r.kb_id)?.weakEvidence) && (r.pages || []).length > 0 && (Number(r.topScore) || 0) >= 8);
    return {
      query: question,
      pages: deduped,
      sufficient: directSufficient || weakSufficient,
      weak_evidence: !directSufficient && weakSufficient,
      sufficientWhy: directSufficient ? '至少一个库存在可用依据' : weakSufficient ? '弱证据库存在相关内容' : '所有库都没有达到强命中的依据',
      maxHk: max('maxHk'), maxStrongHk: max('maxStrongHk'), maxCoverage: max('maxCoverage'),
      topScore: max('topScore'), totalHits: sum('totalHits'), filteredByPrivacy: sum('filteredByPrivacy'),
      kb_scope: ids,
      by_kb: annotated.map((r) => ({ id: r.kb_id, name: r.kb_name, sufficient: Boolean(r.sufficient), pages: (r.pages || []).length, topScore: Number(r.topScore) || 0 })),
      evidence: annotated.flatMap((r) => r.evidence || []),
    };
  }

  readPage(page) {
    return this.client(page.kb_id || this.primaryId).readPage(page);
  }

  readRaw(id, kbId) {
    return this.client(kbId || this.primaryId).readRaw(id);
  }

  async status() {
    const rows = await Promise.all(this.defs.map(async (d) => {
      try {
        const s = await this.client(d.id).status();
        return { id: d.id, name: d.name, ...s, error: null };
      } catch (e) {
        return { id: d.id, name: d.name, error: String(e.message || e) };
      }
    }));
    const ok = rows.filter((r) => !r.error);
    const sum = (key) => ok.reduce((n, r) => n + (Number(r[key]) || 0), 0);
    const byDomain = {};
    const byPrivacy = {};
    for (const r of ok) {
      for (const [k, v] of Object.entries(r.byDomain || {})) byDomain[k] = (byDomain[k] || 0) + v;
      for (const [k, v] of Object.entries(r.byPrivacy || {})) byPrivacy[k] = (byPrivacy[k] || 0) + v;
    }
    const first = ok[0] || {};
    return {
      name: this.defs.length > 1 ? 'Health Agent 多知识库' : first.name,
      raw: sum('raw'), wikiPages: sum('wikiPages'), byDomain, byPrivacy,
      citedRaw: sum('citedRaw'), uncoveredRaw: sum('uncoveredRaw'), reviewPending: sum('reviewPending'),
      routing: first.routing || undefined,
      primaryKbId: this.primaryId,
      kbs: rows,
    };
  }
}
