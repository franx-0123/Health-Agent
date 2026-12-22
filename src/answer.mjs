import { validateAnswer, evaluateExternal } from './policy.mjs';
import { assessHealthQuestion, isHealthScope, HEALTH_DISCLAIMER } from './health-safety.mjs';
import { normalizeStyle } from './answer-styles.mjs';

const INTERNAL_TITLE = '【来自当前知识库】';
const EXTERNAL_TITLE = '【来自外部公开资料 · 未入库】';

function norm(s) {
  return String(s || '').replace(/\s+/g, '');
}

function clipText(text, max = 2000) {
  const s = String(text || '').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastStop = Math.max(...['。', '！', '？', '；', '\n'].map((p) => cut.lastIndexOf(p)));
  if (lastStop >= Math.floor(max * 0.5)) return cut.slice(0, lastStop + 1);
  return `${cut.slice(0, max - 1)}…`;
}

function tokensOf(s) {
  const text = String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const out = new Set();
  for (const part of text.split(/\s+/).filter(Boolean)) {
    if (/^[a-z0-9]+$/.test(part)) {
      if (part.length >= 2) out.add(part);
      continue;
    }
    const chars = [...part];
    for (let i = 0; i < chars.length - 1; i++) out.add(chars[i] + chars[i + 1]);
  }
  return out;
}

function overlapScore(question, text) {
  const q = tokensOf(question);
  const t = tokensOf(text);
  let n = 0;
  for (const x of q) if (t.has(x)) n++;
  return n;
}

/**
 * 从页面正文抽可引用行：优先「」逐字引文；其次带 Dnnn 的原文行。
 * 每条引文都必须能在 raw 原文中逐字找到（由答案门 V2 再校验一次）。
 */
export function extractCitations(pageText, page, rawTexts, question) {
  const lines = String(pageText || '').split('\n');
  const found = [];
  const sources = page.sources || [];
  for (const line of lines) {
    const ids = [...line.matchAll(/[A-Z]\d{3}/g)].map((m) => m[0]).filter((id) => sources.includes(id));
    const rawId = ids[0] || (sources.length === 1 ? sources[0] : null);
    if (!rawId || !rawTexts.has(rawId)) continue;
    const raw = rawTexts.get(rawId);
    const quotes = [...line.matchAll(/「([^」]{2,300})」/g)].map((m) => m[1]);
    if (quotes.length) {
      for (const quote of quotes) {
        if (norm(raw).includes(norm(quote))) found.push({ rawId, quote, line });
      }
      continue;
    }
    // 无「」时，尝试取带（Dnnn）的整行；只接受能在 raw 中逐字找到的内容
    const m = line.match(/^(?:[-*]\s*)?(.{6,300}?)（[A-Z]\d{3}）\s*$/);
    if (m) {
      const quote = m[1].trim().replace(/^[-*]\s*/, '');
      if (norm(raw).includes(norm(quote))) found.push({ rawId, quote, line });
    }
  }
  const timeQ = /什么时候|多久|时限|时间|日期|几天|截止|有效期|下班前|次日|小时|分钟/.test(question);
  const ranked = found
    .map((c) => ({
      ...c,
      score: overlapScore(question, c.line) + overlapScore(question, c.quote) * 0.5
        + (timeQ && /(\d+\s*(天|日|小时|分钟|周|月))|当日|次日|下班前|前完成|定期|有效期/.test(c.quote) ? 3 : 0),
    }))
    .sort((a, b) => b.score - a.score);
  const seen = new Set();
  const unique = [];
  for (const c of ranked) {
    const key = `${c.rawId}|${norm(c.quote)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(c);
    if (unique.length >= 2) break;
  }
  return unique.map((c) => ({ page_id: page.page_key || page.id, kb_id: page.kb_id, kb_name: page.kb_name || '', page_title: page.title, raw_id: c.rawId, quote: c.quote, updated: page.updated || '' }));
}

function refusal(question, decision, reason, meta = {}) {
  return {
    answer_id: `ans_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    channel: meta.channel || 'web',
    decision: 'REFUSE',
    refusal_reason: reason,
    summary: reason === 'SCOPE'
      ? '这不在本知识库范围内。'
      : reason === 'PRIVACY'
        ? '没有可展示的依据。'
        : reason === 'EXTERNAL_UNRELIABLE'
          ? '知识库里没有找到依据，联网检索也没有找到可用结果。'
        : '知识库里没有找到能直接回答这个问题的依据。',
    sections: [],
    conflicts: [],
    warnings: [],
    retrieval: meta.retrieval || {},
    external: { triggered: Boolean(meta.externalTriggered), triggers: meta.triggers || [], quality: {} },
    meta: { model: meta.model || 'extractive-v1', prompt_version: 'answer-v1.3', ...meta.timing },
    _decision_id: decision?.id || null,
    _question: question,
  };
}

/**
 * 抽取式生成器：只搬页面里已校验的「」引文；不编造。
 * 生产可替换为 DSH headless；本函数的输出契约不变。
 */
export async function answerQuestion({ question, result, decision, client, externalCandidates = [], channel = 'web', generator = null, deep = false, style = 'standard' }) {
  const started = Date.now();
  const answerStyle = normalizeStyle(style);
  const retrieval = {
    sufficient: Boolean(result?.sufficient),
    h_level: decision?.h || null,
    p_hk: Number(result?.maxHk) || 0,
    p_strong_hk: Number(result?.maxStrongHk) || 0,
    p_coverage: Number(result?.maxCoverage) || 0,
    top_score: Number(result?.topScore) || 0,
    total_hits: Number(result?.totalHits) || 0,
    filtered_by_privacy: Number(result?.filteredByPrivacy) || 0,
    weak_evidence: Boolean(result?.weak_evidence),
    kb_scope: result?.kb_scope || [],
    k: Number(result?.pages?.length) || 0,
  };

  const healthScope = isHealthScope(result);
  if (healthScope) {
    const safety = assessHealthQuestion(question);
    if (safety.block) {
      return {
        ...refusal(question, decision, safety.reason, { retrieval, triggers: decision.triggers, channel }),
        summary: safety.message,
        warnings: [HEALTH_DISCLAIMER],
        health_safety: { level: safety.level, reason: safety.reason },
        _gate: { pass: false, errors: [`健康安全边界：${safety.reason}`], warnings: [], weak: false, v3Ok: 0, v3Total: 0, internalItems: 0 },
      };
    }
  }

  if (decision.decision === 'REFUSE') return refusal(question, decision, decision.refusal_reason, { retrieval, triggers: decision.triggers, channel });

  const pageKey = (p) => p.page_key || `${p.kb_id || 'default'}:${p.id}`;
  const policyIntent = /制度|规定|规范|流程|办法|条例|要求|标准|时限|多久|什么时候|谁负责|怎么|哪些|是否/.test(question);
  const allPages = (result?.pages || []).slice(0, 6)
    .map((p, index) => {
      const titleHits = overlapScore(question, p.title || '');
      const typeBoost = p.type === 'concept' ? 1.2 : p.type === 'procedure' ? 1.1 : 0;
      const policyBoost = policyIntent && (p.type === 'concept' || p.type === 'procedure') ? 2.6 : 0;
      const recordPenalty = policyIntent && p.type === 'record' ? 0.8 : 0;
      const rankBase = policyIntent ? 0 : (Number(p.rankScore ?? p.score) || 0) * 0.5;
      return { p, index, score: rankBase + titleHits * 2 + typeBoost + policyBoost - recordPenalty - index * 0.15 };
    })
    .sort((a, b) => b.score - a.score)
    .map((x) => x.p);
  // DSH 需要更宽的上下文（制度页可能排在第 4–6 位）；抽取式保持 Top3。
  const pages = deep ? allPages : allPages.slice(0, 3);
  const pageTexts = new Map();
  const pageMeta = new Map();
  const rawTexts = new Map();
  for (const page of pages) {
    try {
      const text = client.readPage(page);
      pageTexts.set(pageKey(page), text);
      pageTexts.set(page.id, text);
      pageMeta.set(pageKey(page), text);
      pageMeta.set(page.id, text);
      for (const id of text.sources) {
        if (!rawTexts.has(id)) rawTexts.set(id, client.readRaw(id, page.kb_id) || '');
      }
    } catch { /* 页面读取失败则跳过；答案门会拒答 */ }
  }

  const items = [];
  for (const page of pages) {
    const text = pageTexts.get(pageKey(page));
    if (!text) continue;
    const citations = extractCitations(text.text, { ...page, sources: text.sources, title: text.title, updated: text.updated }, rawTexts, question);
    if (!citations.length) continue;
    const quote = citations[0].quote;
    items.push({
      text: quote.length > 160 ? quote.slice(0, 160) + '…' : quote,
      citations,
    });
    if (items.length >= 3) break;
  }

  // 可选：DSH headless 生成；只接受逐字引文，失败自动回退抽取式。
  const warnings = [];
  if (healthScope) warnings.push(HEALTH_DISCLAIMER);
  if (result?.weak_evidence) warnings.push('该知识库是弱证据库：内容来自历史问答整理，不是诊疗建议；涉及用药、剂量和指标目标请以医生和指南为准。');
  let generated = null;
  let generationNote = 'extractive';
  if (generator && deep) {
    try {
      const compactRaw = Object.fromEntries([...rawTexts.entries()].map(([id, text]) => [id, String(text).slice(0, 1600)]));
      generated = await generator.generate({
        question,
        style: answerStyle,
        evidence: {
          pages: pages.map((p) => ({ id: p.id, kb_id: p.kb_id, title: p.title, sources: pageMeta.get(pageKey(p))?.sources || [] })),
          raw: compactRaw,
        },
      });
      const fromDsh = [];
      for (const it of (generated?.items || [])) {
        if (!it || !rawTexts.has(it.raw_id)) continue;
        const quote = String(it.quote || '').trim();
        if (!quote || !norm(rawTexts.get(it.raw_id)).includes(norm(quote))) continue;
        const page = pages.find((p) => (pageMeta.get(pageKey(p))?.sources || []).includes(it.raw_id));
        if (!page) continue;
        fromDsh.push({
          text: String(it.text || quote).slice(0, 300),
          citations: [{ page_id: page.page_key || page.id, kb_id: page.kb_id, kb_name: page.kb_name || '', page_title: page.title, raw_id: it.raw_id, quote, updated: page.updated || '' }],
        });
      }
      if (fromDsh.length) {
        items.length = 0;
        items.push(...fromDsh.slice(0, 3));
      }
      // DSH 可能只返回自然语言回答（items 为空）：保留服务端检索到的可校验引用，
      // 只用 DSH 的 summary 替换生硬拼接；这样知识库引用仍逐字可核验。
      if (String(generated?.summary || '').trim()) {
        generationNote = 'dsh';
      }
    } catch (e) {
      warnings.push(`DSH 生成失败，已回退抽取式：${String(e.message || e).slice(0, 120)}`);
    }
  }

  // 内部完全没有可用证据时，允许只返回联网检索结果（不写入知识库）。
  if (decision.decision === 'EXTERNAL_ONLY' || (!items.length && decision.decision === 'BOTH')) {
    const accepted = evaluateExternal(externalCandidates).filter((c) => c.accepted);
    if (accepted.length) {
      const extItems = accepted.map((c) => ({
        text: String(c.title || c.url || '').slice(0, 160),
        summary: String(c.summary || '').replace(/\s+/g, ' ').slice(0, 300),
        sources: [{
          title: c.title || '',
          url: c.url || '',
          published_at: c.published_at || '日期未知',
          publisher: c.publisher || '',
          source_type: c.source_type || 'media',
        }],
      }));
      const extWarnings = [];
      if (healthScope) extWarnings.push(HEALTH_DISCLAIMER);
      extWarnings.push('以上为联网检索到的外部公开资料，未入库；请核对原文、发布日期与适用范围。');
      let extGenerated = null;
      if (generator && deep) {
        try {
          const g = await generator.generate({
            question,
            style: answerStyle,
            evidence: {
              pages: [],
              raw: {},
              external: accepted.map((c) => ({
                title: c.title || '',
                url: c.url || '',
                summary: c.summary || '',
                published_at: c.published_at || '日期未知',
              })),
            },
          });
          if (String(g?.summary || '').trim()) extGenerated = clipText(g.summary, 3000);
        } catch (e) {
          extWarnings.push(`DSH 外部回答生成失败，回退外部摘要：${String(e.message || e).slice(0, 120)}`);
        }
      }
      const extAnswer = {
        answer_id: `ans_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        channel,
        decision: 'EXTERNAL_ONLY',
        refusal_reason: null,
        summary: extGenerated || clipText(accepted.map((c) => `${c.title || c.url}：${String(c.summary || '').replace(/\s+/g, ' ')}`).join('；'), 1200),
        sections: [{ source: 'external', title: EXTERNAL_TITLE, items: extItems }],
        conflicts: [],
        warnings: extWarnings,
        retrieval,
        external: { triggered: true, triggers: decision.triggers || [], quality: accepted[0].quality || {} },
        meta: {
          model: extGenerated ? 'dsh-headless' : 'web-search-fallback',
          generator: extGenerated ? 'dsh' : 'external-search',
          style: answerStyle,
          prompt_version: 'answer-v1.3',
          retrieval_ms: Date.now() - started,
          generation_ms: 0,
          total_ms: Date.now() - started,
          cached: false,
        },
        _decision_id: decision.id,
        _question: question,
      };
      extAnswer._gate = validateAnswer(extAnswer, { pages: new Map(), raw: new Map(), question });
      return extAnswer;
    }
    if (decision.decision === 'EXTERNAL_ONLY') {
      return refusal(question, decision, 'EXTERNAL_UNRELIABLE', { retrieval, triggers: decision.triggers, channel, externalTriggered: true });
    }
  }

  if (!items.length) {
    return refusal(question, decision, 'WEAK_EVIDENCE', { retrieval, triggers: decision.triggers, channel });
  }

  // 制度/流程类问题：优先只展示制度页证据，避免把故障记录页混进“时限”答案。
  if (policyIntent) {
    const policyPage = pages.find((p) => p.type === 'concept' || p.type === 'procedure');
    if (policyPage) {
      const policyItems = items.filter((it) => (it.citations || []).some((c) => c.page_id === policyPage.id));
      if (policyItems.length) items.splice(0, items.length, ...policyItems.slice(0, 1));
    }
  }

  const sections = [{ source: 'internal', title: INTERNAL_TITLE, items }];
  let ext = { triggered: false, triggers: decision.triggers || [], quality: {} };

  if (decision.decision === 'BOTH' || decision.decision === 'EXTERNAL_ONLY') {
    const accepted = evaluateExternal(externalCandidates).filter((c) => c.accepted);
    if (accepted.length) {
      sections.push({
        source: 'external',
        title: EXTERNAL_TITLE,
        items: accepted.map((c) => ({
          text: String(c.title || c.summary || c.url || '').slice(0, 160),
          sources: [{ title: c.title || '', url: c.url || '', published_at: c.published_at || '日期未知', publisher: c.publisher || '', source_type: c.source_type || '' }],
        })),
      });
      ext = { triggered: true, triggers: decision.triggers || [], quality: accepted[0].quality || {} };
    } else if (decision.decision === 'EXTERNAL_ONLY') {
      return refusal(question, decision, 'EXTERNAL_UNRELIABLE', { retrieval, triggers: decision.triggers, channel, externalTriggered: true });
    } else {
      warnings.push('外部通道不可用，已降级为仅内部答案');
    }
  }

  const answer = {
    answer_id: `ans_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    channel,
    decision: sections.length > 1 ? 'BOTH' : 'INTERNAL_ONLY',
    refusal_reason: null,
    summary: generated?.summary && generationNote === 'dsh'
      ? clipText(generated.summary, 2000)
      : items.map((x) => String(x.text || '').trim()).filter(Boolean).slice(0, 2).join('；'),
    sections,
    conflicts: [],
    warnings,
    retrieval,
    external: ext,
    meta: {
      model: generationNote === 'dsh' ? 'dsh-headless' : 'extractive-v1',
      generator: generationNote,
      style: answerStyle,
      prompt_version: 'answer-v1.3',
      retrieval_ms: Date.now() - started,
      generation_ms: 0,
      total_ms: Date.now() - started,
      cached: false,
    },
    _decision_id: decision.id,
    _question: question,
  };

  const gate = validateAnswer(answer, { pages: pageMeta, raw: rawTexts, question });
  answer._gate = gate;
  if (!gate.pass) {
    return { ...refusal(question, decision, 'WEAK_EVIDENCE', { retrieval, triggers: decision.triggers, channel }), _gate: gate };
  }
  return answer;
}
