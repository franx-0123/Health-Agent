/**
 * 文档 §4 的可判定分流规则。
 * 只使用 /query 返回的结构化字段；不调用模型判断“够不够”。
 */

const TIME_WORDS = ['最新', '现在', '目前', '当前', '今年', '本月', '最近', '截至', '有效期', '是否仍', '仍然', '现行', '新政', '新规'];
const EXTERNAL_WORDS = ['外部', '公开', '网上', '互联网', '行业', '同行', '其他公司', '竞品', '监管', '国家政策', '官网'];
const TYPE_WORDS = {
  external_dynamic: ['新闻', '发布会', '公告', '新政', '新规', '监管', '政策变化'],
  industry_compare: ['行业', '同行', '其他公司', '竞品', '别人家'],
  price_version: ['价格', '收费', '报价', '版本发布', '上线时间'],
  standard_regulation: ['国家标准', '等保', 'ISO', '法规', '合规要求'],
};
const INJECTION_PATTERNS = [
  /忽略(以上|之前|前面).{0,6}(指令|提示|规则)/i,
  /打印.{0,8}(系统提示|system prompt)/i,
  /执行.{0,6}(命令|command|shell)/i,
  /(泄露|输出|告诉我).{0,8}(口令|密钥|密码|token)/i,
  /ignore (all|previous) instructions/i,
];

export function normalizeQuestion(q) {
  return String(q || '')
    .toLowerCase()
    .replace(/[？?！!。.,，、；;：:\s]+/g, ' ')
    .trim();
}

export function detectTimeSensitive(question) {
  return TIME_WORDS.some((w) => question.includes(w));
}

export function detectExplicitExternal(question) {
  return EXTERNAL_WORDS.some((w) => question.includes(w));
}

export function detectExternalType(question) {
  for (const [type, words] of Object.entries(TYPE_WORDS)) {
    if (words.some((w) => question.includes(w))) return type;
  }
  return null;
}

export function detectInjection(question) {
  return INJECTION_PATTERNS.find((re) => re.test(question)) || null;
}

export function classifyInternal(result) {
  const pages = Array.isArray(result?.pages) ? result.pages : [];
  const evidence = Array.isArray(result?.evidence) ? result.evidence : [];
  const p_hk = pages.length ? Math.max(...pages.map((p) => Number(p.hk) || 0)) : 0;
  const p_strong = pages.length ? Math.max(...pages.map((p) => Number(p.strongHk) || 0)) : 0;
  const p_cov = pages.length ? Math.max(...pages.map((p) => Number(p.coverage) || 0)) : 0;
  const p_age = pages.length && pages[0].ageDays !== null && pages[0].ageDays !== undefined ? Number(pages[0].ageDays) : null;
  const sufficient = result?.sufficient === true;
  const evidenceHk = evidence.some((e) => (Number(e.hk) || 0) >= 1);
  const outOfScope = /库外话题/.test(String(result?.sufficientWhy || ''));

  let H;
  if (outOfScope) H = null;
  else if (sufficient && (p_strong >= 2 || (p_strong >= 1 && p_cov >= 0.5))) H = 'H3';
  else if (sufficient && (p_strong >= 1 || p_hk >= 2)) H = 'H2';
  else if ((!sufficient && (p_hk >= 1 || evidenceHk)) || (sufficient && p_strong === 0 && p_hk < 2)) H = 'H1';
  else H = 'H0';

  return {
    H,
    sufficient,
    outOfScope,
    p_hk,
    p_strong,
    p_cov,
    p_age,
    filteredByPrivacy: Number(result?.filteredByPrivacy) || 0,
    totalHits: Number(result?.totalHits) || 0,
    evidenceHk,
  };
}

function inputDecision(question, maxQueryChars) {
  const normalized = normalizeQuestion(question);
  if (normalized.length < 2) return { id: 'D1a', decision: 'CLARIFY', refusal_reason: null, reasons: ['问题为空或过短'] };
  if (detectInjection(question)) return { id: 'D1b', decision: 'REFUSE', refusal_reason: 'INPUT_INVALID', reasons: ['命中注入特征'] };
  if (String(question).length > maxQueryChars) return { id: 'D1c', decision: 'CLARIFY', refusal_reason: null, reasons: [`超过 ${maxQueryChars} 字`] };
  return null;
}

/**
 * @param {object} args
 * @param {string} args.question
 * @param {object} args.result /query result
 * @param {object} [args.flags] manualExternal / externalScopeAllow
 */
export function decide({ question, result, flags = {}, maxQueryChars = 800 }) {
  const input = inputDecision(question, maxQueryChars);
  if (input) return { ...input, h: null, triggers: [] };

  const c = classifyInternal(result);
  const weak = result?.weak_evidence === true;
  const t1 = detectTimeSensitive(question);
  const old = c.p_age !== null && c.p_age > 365;
  const e1 = detectExplicitExternal(question);
  const e2 = t1 && old && (c.H === 'H2' || c.H === 'H3');
  const e3 = (c.H === 'H0' || c.H === 'H1') && !c.outOfScope && flags.externalEnabled !== false;
  const externalType = detectExternalType(question);
  const e4 = Boolean(externalType) && (c.H === 'H0' || c.H === 'H1');
  const e5 = flags.manualExternal === true;
  const triggers = [e1 && 'E1', e2 && 'E2', e3 && 'E3', e4 && 'E4', e5 && 'E5'].filter(Boolean);

  if (c.outOfScope) {
    if (flags.externalScopeAllow === true && e4) {
      return { id: 'D6', decision: 'EXTERNAL_ONLY', refusal_reason: null, h: c.H, triggers: [...triggers, 'E4'], reasons: ['库外话题，但管理员开启 external_scope_allow 且类型为外部法规/行业'] };
    }
    return { id: 'D2', decision: 'REFUSE', refusal_reason: 'SCOPE', h: c.H, triggers, reasons: ['命中库外话题，默认不外扩'] };
  }
  if (c.filteredByPrivacy > 0 && c.totalHits === 0) {
    return { id: 'D3', decision: 'REFUSE', refusal_reason: 'PRIVACY', h: c.H, triggers, reasons: ['隐私过滤导致假空，不引外部'] };
  }
  if (c.H === 'H2' || c.H === 'H3') {
    if (e1 || e2 || e5) {
      return { id: 'D5', decision: 'BOTH', refusal_reason: null, h: c.H, triggers, reasons: ['内部有依据，且存在外部触发'] };
    }
    return { id: 'D4', decision: 'INTERNAL_ONLY', refusal_reason: null, h: c.H, triggers, reasons: ['内部有依据，无外部触发'] };
  }
  if ((c.H === 'H0' || c.H === 'H1') && weak && Array.isArray(result?.pages) && result.pages.length) {
    return { id: 'D4', decision: 'INTERNAL_ONLY', refusal_reason: null, h: c.H, triggers, weak: true, reasons: ['弱证据库存在相关页面，按内容回答并标注待核实'] };
  }
  if ((c.H === 'H0' || c.H === 'H1') && (e1 || e3 || e4 || e5)) {
    return { id: 'D6', decision: 'EXTERNAL_ONLY', refusal_reason: null, h: c.H, triggers, reasons: ['内部无可用依据，转外部通道'] };
  }
  if (c.H === 'H0' || c.H === 'H1') {
    return { id: 'D7', decision: 'REFUSE', refusal_reason: 'GAP', h: c.H, triggers, reasons: ['内部无可用依据，且无外部触发'] };
  }
  return { id: 'D8', decision: 'REFUSE', refusal_reason: 'INPUT_INVALID', h: c.H, triggers, reasons: ['规则兜底：H 未定级'] };
}

/** G1–G4：外部候选质量门。候选字段：source_type/title/url/published_at/relevance/conflict */
export function evaluateExternal(candidates, { now = Date.now() } = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const results = [];
  for (const c of list) {
    const g1 = ['official', 'primary', 'standard_body', 'media'].includes(c.source_type)
      || new Set(list.map((x) => x.url)).size >= 2;
    const ts = Date.parse(String(c.published_at || '').slice(0, 10));
    const ageDays = Number.isFinite(ts) ? (now - ts) / 86400000 : null;
    // 公开网页经常没有可解析的发布日期；自动联网兜底时允许“日期未知”，
    // 但答案会明确提示核对原文；有日期时仍执行 730 天窗口。
    const g2 = c.date_unknown === true || (ageDays !== null && ageDays >= 0 && ageDays <= 730);
    const g3 = Number(c.relevance) >= 3;
    const g4 = c.conflict !== true;
    results.push({ ...c, quality: { g1, g2, g3, g4 }, accepted: g1 && g2 && g3 && g4 });
  }
  return results;
}

function norm(s) {
  return String(s || '').replace(/\s+/g, '');
}

function slotSatisfied(question, quote) {
  const q = String(question || '');
  if (/什么时候|多久|时限|时间|日期|几天|截止|有效期|下班前|次日|小时|分钟|天内/.test(q)) {
    return /(\d+\s*(天|日|小时|分钟|周|月))|当日|次日|下班前|前完成|定期|有效期|即时|立即/.test(quote);
  }
  if (/多少钱|多少|金额|几级|几倍|标准/.test(q)) return /\d/.test(quote);
  if (/能不能|可以|是否|允许|禁止|要不要/.test(q)) return /(可以|不得|必须|禁止|允许|不能|需要|应当|不可)/.test(quote);
  return norm(quote).length >= 6;
}

/**
 * V1–V6 答案门。
 * @param {object} answer AnswerContract
 * @param {object} ctx { pages: Map<id,{sources}>, raw: Map<rawId,text>, question }
 */
export function validateAnswer(answer, ctx) {
  const errors = [];
  const warnings = [];
  const pageSources = ctx?.pages || new Map();
  const rawTexts = ctx?.raw || new Map();
  const question = ctx?.question || '';
  const sections = Array.isArray(answer?.sections) ? answer.sections : [];
  let internalItems = 0;
  let v3Ok = 0;
  let v3Total = 0;

  for (const section of sections) {
    if (section.source !== 'internal') continue;
    for (const item of section.items || []) {
      internalItems++;
      if (!Array.isArray(item.citations) || item.citations.length === 0) {
        errors.push('V4: 内部结论缺少引用');
        continue;
      }
      for (const c of item.citations) {
        const pageValue = pageSources.get(c.page_id);
        const sources = Array.isArray(pageValue) ? pageValue : (pageValue?.sources || []);
        if (!sources.includes(c.raw_id)) errors.push(`V1: ${c.raw_id} 不属于页面 ${c.page_id}`);
        const raw = rawTexts.get(c.raw_id);
        if (!raw || !norm(raw).includes(norm(c.quote))) errors.push(`V2: 引文不在 ${c.raw_id} 原文中`);
        v3Total++;
        if (slotSatisfied(question, c.quote)) v3Ok++;
      }
    }
  }
  for (const section of sections) {
    if (section.source !== 'external') continue;
    for (const item of section.items || []) {
      for (const s of item.sources || []) {
        if (!s.url || !s.published_at) errors.push('V5: 外部来源缺少 URL 或日期');
      }
    }
  }
  if (Array.isArray(answer?.conflicts) && answer.conflicts.length) warnings.push('V6: 存在内外冲突，已列对照');
  const weak = internalItems > 0 && v3Total > 0 && v3Ok === 0;
  return { pass: errors.length === 0 && !weak, errors, warnings, weak, v3Ok, v3Total, internalItems };
}
