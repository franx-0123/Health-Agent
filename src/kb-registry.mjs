import { JwikiClient } from './jwiki-client.mjs';

// 弱证据库不是“有页面就算命中”：topScore 低于 12 的随机片段按无依据处理，
// 避免“四大法王ef”这类无关输入被低分页面硬接住。
const WEAK_TOP_SCORE = 12;

// 低分命中还要看“问题词”是否真的出现在候选页里；否则“2026年流感疫苗”
// 会因为年份/通用词命中一堆 2026 的无关页面。数字、时间词、疑问词先剔除。
function weakPageRelevant(question, result) {
  const top = (result?.pages || [])[0];
  if (!top) return false;
  const clean = (s) => String(s || '').toLowerCase()
    .replace(/[0-9０-９]/g, '')
    .replace(/(什么时候|怎么|什么|如何|为什么|有没有|能不能|可以|应该|吗|呢|的|了|对|有|和|与|及|影响|怎么办|解决|玩意|这是|这个|那个|一下|请问|帮我|告诉|我)/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
  const q = clean(question);
  const p = clean(`${top.title || ''} ${top.snippet || ''}`);
  if (q.length < 2 || p.length < 2) return false;
  const grams = new Set();
  for (let i = 0; i < q.length - 1; i += 1) grams.add(q.slice(i, i + 2));
  return [...grams].some((g) => p.includes(g));
}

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
      const weak = Boolean(this.def(r.kb_id)?.weakEvidence) && (r.pages || []).length > 0 && (Number(r.topScore) || 0) >= WEAK_TOP_SCORE && weakPageRelevant(question, r);
      return {
        ...r,
        sufficient: Boolean(r.sufficient) || weak,
        weak_evidence: !r.sufficient && weak,
        sufficientWhy: r.sufficient ? r.sufficientWhy : weak ? '弱证据库存在相关内容' : r.sufficientWhy,
        kb_scope: ids,
        by_kb: [{ id: r.kb_id, name: r.kb_name, sufficient: Boolean(r.sufficient), pages: (r.pages || []).length, topScore: Number(r.topScore) || 0 }],
      };
    }
    const eligible = annotated.filter((r) => r.sufficient || (Boolean(this.def(r.kb_id)?.weakEvidence) && (r.pages || []).length > 0 && (Number(r.topScore) || 0) >= WEAK_TOP_SCORE && weakPageRelevant(question, r)));
    const pages = (eligible.length ? eligible : annotated).flatMap((r) => r.pages || [])
      .sort((a, b) => (Number(b.rankScore ?? b.score) || 0) - (Number(a.rankScore ?? a.score) || 0));
    const seen = new Set();
    const deduped = pages.filter((p) => (seen.has(p.page_key) ? false : (seen.add(p.page_key), true))).slice(0, k);
    const max = (key) => Math.max(0, ...annotated.map((r) => Number(r[key]) || 0));
    const sum = (key) => annotated.reduce((n, r) => n + (Number(r[key]) || 0), 0);
    const directSufficient = annotated.some((r) => Boolean(r.sufficient));
    const weakSufficient = annotated.some((r) => Boolean(this.def(r.kb_id)?.weakEvidence) && (r.pages || []).length > 0 && (Number(r.topScore) || 0) >= WEAK_TOP_SCORE && weakPageRelevant(question, r));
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
