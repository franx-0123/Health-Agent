import crypto from 'node:crypto';

export const STATES = [
  'collected', 'ai_reviewed', 'pending_human', 'needs_info', 'approved',
  'registered', 'ingesting', 'ingested', 'published', 'rejected', 'failed',
];

const ALLOWED = new Map([
  ['collected', new Set(['ai_reviewed', 'failed'])],
  ['ai_reviewed', new Set(['pending_human'])],
  ['pending_human', new Set(['approved', 'rejected', 'needs_info', 'registered'])],
  ['needs_info', new Set(['pending_human', 'rejected'])],
  ['approved', new Set(['ingesting', 'pending_human', 'registered'])],
  ['ingesting', new Set(['ingested', 'needs_info', 'failed'])],
  ['ingested', new Set(['published', 'failed'])],
  ['failed', new Set(['ingesting', 'rejected'])],
  ['rejected', new Set(['pending_human'])],
  ['published', new Set()],
  ['registered', new Set()],
]);

function nowIso() { return new Date().toISOString(); }
function id() { return `ext_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`; }

function sourceTrust(sourceType) {
  return ({ official: 40, primary: 38, standard_body: 38, media: 30, industry: 20 })[sourceType] ?? 5;
}

function sourceTier(url = '', sourceType = '') {
  const u = String(url).toLowerCase();
  if (/who\.int|nhc\.gov\.cn|gov\.cn|cdc\.gov|fda\.gov|ema\.europa\.eu|nice\.org\.uk/.test(u)) return 'A';
  if (/pubmed|ncbi\.nlm\.nih\.gov|cochrane|mayoclinic|msdmanuals|uptodate|nejm|bmj\.com|lancet/.test(u)) return 'B';
  if (/\.org\.cn|\.edu\.cn|hospital|health\.baidu|dxy\.cn/.test(u) || sourceType === 'standard_body') return 'C';
  return 'D';
}

function scoreText(text) {
  const s = String(text || '');
  const numbers = (s.match(/\d+(?:\.\d+)?/g) || []).length;
  const headings = (s.match(/^#{1,6}\s+/gm) || []).length;
  return Math.min(40, numbers * 5 + headings * 3);
}

export class ReviewService {
  constructor({ store, jwiki = null, ingestFn = null }) {
    this.store = store;
    this.jwiki = jwiki;
    this.ingestFn = ingestFn;
  }

  list({ status } = {}) {
    const items = this.store.candidates().items;
    return status ? items.filter((x) => x.status === status) : items;
  }

  get(idValue) {
    return this.store.candidates().items.find((x) => x.id === idValue) || null;
  }

  _save(items) {
    this.store.saveCandidates({ updatedAt: nowIso(), items });
  }

  _transition(candidate, to, { operator = 'system', reason = '', detail = {} } = {}) {
    const allowed = ALLOWED.get(candidate.status) || new Set();
    if (!allowed.has(to)) throw new Error(`illegal transition ${candidate.status} -> ${to}`);
    const from = candidate.status;
    candidate.status = to;
    candidate.updated_at = nowIso();
    this.store.appendEvent({ candidate_id: candidate.id, from, to, operator, reason, detail, ts: nowIso() });
  }

  async aiReview(candidate) {
    let dup = { label: 'new', of: null, reason: '未找到重复页面' };
    if (this.jwiki) {
      try {
        const r = await this.jwiki.query(`${candidate.title} ${String(candidate.text).slice(0, 200)}`, { k: 5 });
        const pages = r.pages || [];
        const strong = Math.max(0, ...pages.map((p) => Number(p.strongHk) || 0));
        if (r.sufficient && strong >= 2) dup = { label: 'duplicate', of: pages[0]?.id || null, reason: `强命中 ${strong} 个主题词` };
        else if (r.sufficient) dup = { label: 'partial', of: pages[0]?.id || null, reason: '存在相关页面' };
      } catch { /* 初判失败不阻塞入队，人工兜底 */ }
    }
    const trust = Math.min(100, sourceTrust(candidate.source_type) + (candidate.url ? 20 : 0) + (candidate.published_at ? 20 : 0) + scoreText(candidate.text) / 2);
    const value = Math.min(100, Math.min(40, Math.round(String(candidate.text || '').length / 50)) + (candidate.text.match(/制度|流程|规范|标准|要求/g) ? 20 : 0) + (candidate.text.match(/\d+/g) ? 20 : 0) + 20);
    let form = 'reject';
    if (trust >= 70 && value >= 60 && dup.label === 'new') form = 'new';
    else if (trust >= 50 && value >= 40) form = 'merge';
    else if (candidate.url) form = 'reference';
    const verdict = {
      version: 'ext-review-v1.0',
      candidate_id: candidate.id,
      dup,
      trust: { score: Math.round(trust), level: trust >= 70 ? 'high' : trust >= 50 ? 'medium' : 'low', reasons: [candidate.source_type, candidate.url ? '有 URL' : '无 URL', candidate.published_at ? '有日期' : '无日期'] },
      value: { score: Math.round(value), level: value >= 60 ? 'high' : value >= 40 ? 'medium' : 'low', reasons: [`${String(candidate.text || '').length} 字`, '规则评分'] },
      classification: { domain: '', page: dup.of, type: 'concept', tags: [], audience: ['全员'] },
      form,
      conflict: { flag: false, items: [] },
      summary: `AI 初判：${form}；可信 ${Math.round(trust)}，价值 ${Math.round(value)}，重复 ${dup.label}`,
      warnings: ['外部资料未入库'],
    };
    candidate.ai_verdict = verdict;
    candidate.ai_score = { trust: verdict.trust.score, value: verdict.value.score, dup: dup.label, conflict: false };
    candidate.suggested_form = form;
    candidate.suggested_page = dup.of;
    return verdict;
  }

  async submit({ url = '', title = '', text = '', sourceType = 'unknown', publishedAt = '', submittedBy = 'anonymous', targetKb = '' }) {
    if (!String(text).trim() && !url) throw new Error('text or url required');
    const hash = crypto.createHash('sha256').update(String(text)).digest('hex');
    const existing = this.store.candidates().items;
    if (existing.some((x) => x.content_hash === hash && !['rejected', 'failed'].includes(x.status))) {
      throw new Error('duplicate candidate: same content already in review');
    }
    const recentRejected = existing.find((x) => x.source_url === url && x.status === 'rejected'
      && Date.now() - Date.parse(x.decided_at || x.updated_at || 0) < 90 * 86400000);
    if (url && recentRejected) throw new Error('cooldown: same source rejected within 90 days');
    const candidate = {
      id: id(),
      source_url: url,
      source_name: '',
      source_type: sourceType,
      source_tier: sourceTier(url, sourceType),
      target_kb: targetKb,
      medical_review_status: targetKb === 'health' ? 'required' : 'not_required',
      medical_reviewed_by: '',
      medical_reviewed_at: '',
      published_at: publishedAt,
      fetched_at: nowIso(),
      title: title || String(text).slice(0, 40),
      text: String(text || ''),
      content_hash: hash,
      simhash: '',
      status: 'collected',
      submitted_by: submittedBy,
      ai_verdict: null,
      ai_score: null,
      suggested_form: null,
      suggested_page: null,
      human_decision: null,
      human_reason: '',
      decided_by: '',
      decided_at: '',
      jwiki_raw_id: '',
      jwiki_page: '',
      ingest_error: '',
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    const items = this.store.candidates().items;
    items.unshift(candidate);
    this._save(items);
    const verdict = await this.aiReview(candidate);
    this._transition(candidate, 'ai_reviewed', { reason: 'AI 初判完成', detail: { form: verdict.form } });
    this._transition(candidate, 'pending_human', { reason: '进入人工终审' });
    this._save(items);
    return candidate;
  }

  decide(idValue, { action, reason = '', operator = 'admin', form = null, targetPage = null } = {}) {
    const items = this.store.candidates().items;
    const c = items.find((x) => x.id === idValue);
    if (!c) throw new Error('candidate not found');
    if (c.status === 'failed') {
      if (action !== 'reject') throw new Error('failed candidate can only be rejected; edit and resubmit as a new candidate');
      if (!reason) throw new Error('reject reason required');
      c.human_decision = 'reject';
      c.human_reason = reason;
      c.decided_by = operator;
      c.decided_at = nowIso();
      this._transition(c, 'rejected', { operator, reason });
      this._save(items);
      return c;
    }
    if (c.status !== 'pending_human' && c.status !== 'needs_info') throw new Error(`candidate is ${c.status}, not pending`);
    if (action === 'reject') {
      if (!reason) throw new Error('reject reason required');
      c.human_decision = 'reject';
      c.human_reason = reason;
      c.decided_by = operator;
      c.decided_at = nowIso();
      this._transition(c, 'rejected', { operator, reason });
    } else if (action === 'needs_info') {
      if (!reason) throw new Error('needs_info reason required');
      c.human_decision = 'needs_info';
      c.human_reason = reason;
      this._transition(c, 'needs_info', { operator, reason });
    } else if (action === 'approve') {
      if (c.target_kb === 'health' && c.medical_review_status !== 'approved') {
        throw new Error('健康库候选必须先通过医学审核，不能直接 approve');
      }
      const chosen = form || c.suggested_form || 'merge';
      if (chosen === 'reference') {
        c.human_decision = 'approve';
        c.human_reason = reason;
        c.suggested_form = 'reference';
        c.decided_by = operator;
        c.decided_at = nowIso();
        this._transition(c, 'registered', { operator, reason: reason || '仅登记外部参考' });
      } else {
        if (chosen === 'merge' && !targetPage && !c.suggested_page) throw new Error('merge requires target page');
        c.human_decision = 'approve';
        c.human_reason = reason;
        c.suggested_form = chosen;
        c.jwiki_page = targetPage || c.suggested_page || '';
        c.decided_by = operator;
        c.decided_at = nowIso();
        this._transition(c, 'approved', { operator, reason, detail: { form: chosen, target: c.jwiki_page } });
      }
    } else {
      throw new Error('unknown action');
    }
    this._save(items);
    return c;
  }

  medicalReview(idValue, { operator = 'admin', note = '' } = {}) {
    const items = this.store.candidates().items;
    const c = items.find((x) => x.id === idValue);
    if (!c) throw new Error('candidate not found');
    if (c.status !== 'pending_human' && c.status !== 'needs_info') throw new Error(`candidate is ${c.status}, not awaiting medical review`);
    if (c.target_kb !== 'health') throw new Error('candidate is not a health candidate');
    c.medical_review_status = 'approved';
    c.medical_reviewed_by = operator;
    c.medical_reviewed_at = nowIso();
    c.updated_at = nowIso();
    this.store.appendEvent({ candidate_id: c.id, from: c.status, to: c.status, operator, reason: note || '医学审核通过', detail: { medical_review: 'approved' }, ts: nowIso() });
    this._save(items);
    return c;
  }

  async ingest(idValue, { operator = 'worker-ingest', ingestFn = this.ingestFn } = {}) {
    const items = this.store.candidates().items;
    const c = items.find((x) => x.id === idValue);
    if (!c) throw new Error('candidate not found');
    if (c.status !== 'approved') throw new Error('candidate must be approved before ingest');
    if (!ingestFn) throw new Error('ingest disabled: worker-ingest not configured');
    if (c.suggested_form === 'reference') throw new Error('reference candidates are not ingested');
    this._transition(c, 'ingesting', { operator, reason: '开始入库' });
    this._save(items);
    try {
      const out = await ingestFn(c);
      c.jwiki_raw_id = out?.rawId || c.jwiki_raw_id;
      c.jwiki_page = out?.page || c.jwiki_page;
      this._transition(c, 'ingested', { operator, reason: '写入完成', detail: { rawId: c.jwiki_raw_id } });
      this._transition(c, 'published', { operator, reason: 'verify 通过' });
      this._save(items);
      return c;
    } catch (e) {
      c.ingest_error = String(e.message || e);
      this._transition(c, 'failed', { operator, reason: c.ingest_error });
      this._save(items);
      throw e;
    }
  }

  reopen(idValue, { operator = 'admin', reason = '' } = {}) {
    const items = this.store.candidates().items;
    const c = items.find((x) => x.id === idValue);
    if (!c) throw new Error('candidate not found');
    if (c.status !== 'rejected') throw new Error('only rejected can reopen');
    if (!reason) throw new Error('reopen reason required');
    const decided = Date.parse(c.decided_at || c.updated_at || 0);
    if (Number.isFinite(decided) && Date.now() - decided < 90 * 86400000) throw new Error('cooldown: 90 days not elapsed');
    this._transition(c, 'pending_human', { operator, reason });
    this._save(items);
    return c;
  }
}
