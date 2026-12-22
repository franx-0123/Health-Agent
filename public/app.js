const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso).slice(0, 16) : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const pct = (v) => `${Math.round((Number(v) || 0) * 100)}%`;
const roleName = (r) => ({ admin: '管理员', reviewer: '审核员', medical_reviewer: '医学审核', user: '普通用户' }[r] || r);
const STYLE_LABELS = { standard: '标准', yujie: '御姐', mengnan: '猛男', loli: '萝莉', girlfriend: '女朋友' };
const WAIT_LINES = [
  '正在翻知识库的每一页…',
  '把零散线索串成一条线…',
  '给每个结论找一句原文撑腰…',
  '正在把医学黑话翻译成人话…',
  '喝口水，答案马上到…',
  '思考使我快乐，也使我秃头…',
  '认真想，不糊弄你…',
  '知识库有点大，正在抄近路…',
  '正在检查有没有答非所问…',
  '快好了，再等我一下下…',
  '正在给答案做最后一遍体检…',
  '稳住，好答案值得多等几秒…',
];
let loadingTimer = null;
let loadingStarted = 0;

const state = {
  view: 'ask', user: null, chats: [], queue: [], queueStatus: 'pending_human',
  metrics: null, selected: null, status: null,
  style: (() => { try { return localStorage.getItem('health_agent_style') || 'standard'; } catch { return 'standard'; } })(),
  typing: null,
};
let typingTimer = null;
const meta = {
  ask: ['问答', '先查知识库，答不出就明说'],
  review: ['审核', '外部内容先审后入库'],
  dashboard: ['看板', '检索、拒答与队列'],
  status: ['我的', '账号、知识库与边界'],
};

async function api(path, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 130000);
  let r;
  try {
    r = await fetch(path, {
      ...options,
      signal: ctrl.signal,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('请求超时（约 130 秒），请稍后重试');
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (r.status === 401) { location.href = '/login'; throw new Error('未登录'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail || data.error || `HTTP ${r.status}`);
  return data;
}

let toastTimer;
function toast(msg, type = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
}

function setView(view) {
  if (view === 'review' && state.user?.role === 'user') view = 'ask';
  state.view = view;
  $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${view}`));
  $('#view-title').textContent = meta[view][0];
  $('#view-subtitle').textContent = meta[view][1];
  history.replaceState(null, '', `#${view}`);
  if (view === 'review') loadReview();
  if (view === 'dashboard') loadDashboard();
  if (view === 'status') loadStatus();
}

function renderIdentity() {
  const u = state.user;
  if (!u) return;
  const initial = (u.name || u.username || '?').slice(0, 1);
  $('#avatar').textContent = initial;
  $('#user-name').textContent = u.name || u.username;
  $('#user-role').textContent = roleName(u.role);
  $('#account-avatar').textContent = initial;
  $('#account-name').textContent = u.name || u.username;
  $('#account-username').textContent = `@${u.username} · ${roleName(u.role)}`;
  $('#must-banner').classList.toggle('hidden', !u.must_change);
  $('#members-block').classList.toggle('hidden', u.role !== 'admin');
  if (u.role === 'user') $$('[data-view="review"]').forEach((b) => b.classList.add('hidden'));
  document.title = `Health Agent · ${meta[state.view][0]}`;
}

/* ---------- ask ---------- */
function welcome() {
  return `<div class="welcome"><h1>猜你想要</h1><p>关心的事，我会替你留意着</p>
    <div class="topic-list">
      <button class="topic" data-q="高血压对血管有什么影响"><span class="topic-icon">❤️</span><span class="topic-body"><b>高血压对血管的影响</b><small>机制、血管内皮与斑块</small></span><span class="topic-plus">+</span></button>
      <button class="topic" data-q="胰岛素抵抗和血糖有什么关系"><span class="topic-icon">🩸</span><span class="topic-body"><b>胰岛素抵抗与血糖</b><small>血糖、胰岛素与代谢</small></span><span class="topic-plus">+</span></button>
      <button class="topic" data-q="尿酸高与痛风怎么饮食"><span class="topic-icon">🦶</span><span class="topic-body"><b>尿酸高与痛风</b><small>饮食、嘌呤与发作</small></span><span class="topic-plus">+</span></button>
      <button class="topic" data-q="睡眠不好和昼夜节律有什么关系"><span class="topic-icon">🌙</span><span class="topic-body"><b>睡眠与昼夜节律</b><small>光照、皮质醇与修复</small></span><span class="topic-plus">+</span></button>
    </div></div>`;
}
function renderChat() {
  const chat = $('#chat');
  if (!state.chats.length) { chat.innerHTML = welcome(); stopLoadingTicker(); return; }
  chat.innerHTML = state.chats.map((m) => {
    if (m.type === 'user') return `<div class="msg user"><div class="bubble">${esc(m.text)}</div></div>`;
    if (m.type === 'loading') return `<div class="msg"><div class="bubble muted loading-card" id="loading-card">
      <div class="loading-head"><span class="loading-dot"></span><span>深度思考中</span><span class="loading-time" id="loading-time">已处理 0s</span></div>
      <div class="loading-line" id="loading-line">${WAIT_LINES[0]}</div>
    </div></div>`;
    return `<div class="msg">${answerHtml(m.answer)}</div>`;
  }).join('');
  scrollChatToBottom();
  syncLoadingTicker();
}

function stopLoadingTicker() {
  if (loadingTimer) { clearInterval(loadingTimer); loadingTimer = null; }
}

function syncLoadingTicker() {
  if (!document.getElementById('loading-card')) { stopLoadingTicker(); return; }
  if (loadingTimer) return;
  loadingStarted = Date.now();
  loadingTimer = setInterval(() => {
    const line = document.getElementById('loading-line');
    const time = document.getElementById('loading-time');
    if (!line) { stopLoadingTicker(); return; }
    const elapsed = Math.floor((Date.now() - loadingStarted) / 1000);
    if (time) time.textContent = `已处理 ${elapsed}s`;
    line.textContent = WAIT_LINES[Math.floor(elapsed / 2.4) % WAIT_LINES.length];
  }, 500);
}

function scrollChatToBottom() {
  // 外壳固定：真正滚动的是 #screen；顶部、输入区和 Tabbar 不再随页面滚动。
  const chat = $('#chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
  const go = () => {
    const screen = $('#screen');
    if (screen) screen.scrollTop = screen.scrollHeight;
  };
  requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
}
function richInline(s) {
  return String(s || '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}
function richText(text) {
  const safe = esc(String(text || '').trim());
  let lines = safe.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (lines.length === 1 && lines[0].length > 180) {
    const sents = lines[0].split(/(?<=[。！？!?])/).filter(Boolean);
    lines = [];
    for (let i = 0; i < sents.length; i += 2) lines.push(sents.slice(i, i + 2).join(''));
  }
  return lines.map((line) => {
    if (/^#{1,3}\s+/.test(line)) return `<div class="md-h">${richInline(line.replace(/^#{1,3}\s+/, ''))}</div>`;
    const num = line.match(/^(\d+)[.、)）]\s*(.+)$/);
    if (num) return `<div class="md-li"><span class="md-num">${num[1]}.</span><span>${richInline(num[2])}</span></div>`;
    if (/^[-•·]\s*/.test(line)) return `<div class="md-li"><span class="md-num">•</span><span>${richInline(line.replace(/^[-•·]\s*/, ''))}</span></div>`;
    return `<p class="md-p">${richInline(line)}</p>`;
  }).join('');
}
function answerHtml(a) {
  const typing = Boolean(state.typing && state.typing.id === a.answer_id);
  const gate = a.gate || {};
  const decision = a.decision === 'REFUSE' ? `<span class="badge bad">${esc(a.refusal_reason || 'REFUSE')}</span>` : `<span class="badge ok">${esc(a.decision)}</span>`;
  const model = a.meta?.generator === 'dsh' ? 'DSH' : '抽取式';
  const styleLabel = STYLE_LABELS[a.meta?.style] || '';
  const summary = String(a.summary || '').trim();
  const mainTexts = [];
  const evidenceGroups = [];
  let evidenceCount = 0;
  for (const s of a.sections || []) {
    for (const i of s.items || []) {
      const text = String(i.text || '').trim();
      // 外部来源标题只放在“查看依据”，不混进正文，避免出现“如何_百度百科”这类裸标题。
      if (s.source !== 'external' && text && !summary.includes(text.slice(0, 24)) && !mainTexts.includes(text)) mainTexts.push(text);
      const rows = [];
      for (const c of i.citations || []) {
        rows.push(`<div class="cite"><b>${esc(c.raw_id)}</b><span>「${esc(c.quote)}」 <span class="muted">· ${esc(c.kb_name || '')} ${esc(c.page_title || '')}</span></span></div>`);
      }
      for (const x of i.sources || []) {
        rows.push(`<div class="cite"><b>URL</b><span>${esc(x.url || '')} <span class="muted">· ${esc(x.published_at || '')}</span></span></div>`);
      }
      if (rows.length) {
        evidenceCount += rows.length;
        evidenceGroups.push(`<div class="evidence-group"><div class="evidence-quote">${esc(text || s.title || '')}</div>${rows.join('')}</div>`);
      }
    }
  }
  const answerTexts = mainTexts.map((t) => `<div class="answer-text">${richText(t)}</div>`).join('');
  const evidence = evidenceCount
    ? `<details class="evidence"><summary>查看依据（${evidenceCount} 条）</summary><div class="evidence-body">${evidenceGroups.join('')}</div></details>`
    : '';
  return `<div class="bubble answer">
    <div class="answer-head">${decision}<span class="badge">${esc(model)}</span><span class="badge">V1–V6 ${gate.pass ? '通过' : '未过'}</span>${styleLabel && a.meta?.style !== 'standard' ? `<span class="badge style-badge">${esc(styleLabel)}</span>` : ''}${a.retrieval?.weak_evidence ? '<span class="badge">弱证据</span>' : ''}</div>
    <div class="answer-body"><div class="summary">${typing ? `<p class="md-p">${esc(state.typing.text.slice(0, state.typing.shown))}<span class="typing-cursor">▍</span></p>` : richText(summary)}</div>${typing ? '' : answerTexts}${typing ? '' : evidence}
      ${typing ? '' : (a.warnings || []).map((w) => `<div class="gate-note">${esc(w)}</div>`).join('')}
      ${(gate.errors || []).length ? `<div class="gate-note">${gate.errors.map(esc).join('；')}</div>` : ''}
    </div>
    <div class="answer-foot"><span>${esc(a.meta?.total_ms ?? '—')} ms · ${esc(a.meta?.prompt_version || '')}</span>
      <div class="answer-actions">${a.retryQuestion ? `<button data-retry="${esc(a.retryQuestion)}">重试</button>` : ''}<button data-copy>复制</button><button data-rate="up" data-id="${esc(a.answer_id || '')}">有帮助</button><button data-rate="down" data-id="${esc(a.answer_id || '')}">没答到</button></div>
    </div></div>`;
}
function stopTyping() {
  if (typingTimer) { clearInterval(typingTimer); typingTimer = null; }
  state.typing = null;
}
function startTyping(a) {
  stopTyping();
  const text = String(a.summary || '').trim();
  if (text.length < 40) return;
  state.typing = { id: a.answer_id, text, shown: 0 };
  typingTimer = setInterval(() => {
    if (!state.typing) return;
    state.typing.shown = Math.min(state.typing.text.length, state.typing.shown + 2);
    if (state.typing.shown >= state.typing.text.length) {
      clearInterval(typingTimer);
      typingTimer = null;
      state.typing = null;
    }
    renderChat();
  }, 30);
}
async function ask(question) {
  if (!question.trim()) return;
  stopTyping();
  state.chats.push({ type: 'user', text: question }, { type: 'loading' });
  renderChat();
  $('#question').value = '';
  try {
    const a = await api('/api/ask', { method: 'POST', body: JSON.stringify({ question, deep: $('#deep').checked, manualExternal: $('#manualExternal').checked, kb: $('#kb-select').value, style: state.style }) });
    state.chats = state.chats.filter((x) => x.type !== 'loading');
    state.chats.push({ type: 'answer', answer: a });
    startTyping(a);
    renderChat();
  } catch (e) {
    state.chats = state.chats.filter((x) => x.type !== 'loading');
    const raw = String(e && e.message || e || '');
    const message = /failed to fetch|networkerror|load failed|network request failed/i.test(raw)
      ? '请求没有完成：网络连接中断，或等待时间过长。请检查网络后重试；如果多次失败，告诉我发生时间，我查服务端日志。'
      : `请求失败：${raw || '未知错误'}`;
    state.chats.push({ type: 'answer', answer: { decision: 'REFUSE', refusal_reason: 'REQUEST_FAILED', summary: message, sections: [], meta: {}, retryQuestion: question } });
    renderChat();
  }
}

/* ---------- review ---------- */
function renderReviewStats() {
  const q = state.metrics?.queue || {};
  const items = [['待审', q.pending || 0, '等待人工确认'], ['已通过', q.approved || 0, '等待入库'], ['已入库', q.published || 0, 'verify 通过'], ['失败', q.failed || 0, '查看原因并处理'], ['已驳回', q.rejected || 0, '90 天冷却']];
  $('#review-kpis').innerHTML = items.map(([l, v, h]) => `<div class="stat"><span>${l}</span><b>${v}</b><small>${h}</small></div>`).join('');
}
function statusName(s) {
  return ({ pending_human: '待审', approved: '已通过', rejected: '已驳回', published: '已入库', registered: '仅登记', needs_info: '待补充', failed: '失败', ingesting: '入库中', ingested: '已写入' })[s] || s;
}
function renderQueue() {
  const kw = ($('#queue-search').value || '').toLowerCase();
  const rows = state.queue.filter((c) => !kw || [c.title, c.source_url, c.submitted_by].some((x) => String(x || '').toLowerCase().includes(kw)));
  $('#queue').innerHTML = rows.map((c) => `<div class="card ${c.status === 'failed' ? 'failed' : ''}" data-id="${esc(c.id)}">
    <h3>${esc(c.title || '未命名')}</h3>
    <div class="meta"><span>${esc(c.source_type || 'unknown')}</span><span>${esc(c.published_at || '无日期')}</span><span>${esc(c.source_url || '手工提交')}</span></div>
    <div class="card-foot"><span>${esc(c.suggested_form || '—')}${c.suggested_page ? ` → ${esc(c.suggested_page)}` : ''}</span><span>${statusName(c.status)} · ${fmt(c.updated_at)}</span></div>
    ${c.status === 'failed' ? `<div class="card-error">${esc(String(c.ingest_error || '入库失败，打开详情查看原因').slice(0, 120))}</div>` : ''}
  </div>`).join('');
  $('#queue-empty').classList.toggle('hidden', rows.length > 0);
}
async function loadReview() {
  try {
    const [m, q] = await Promise.all([api('/api/admin/metrics'), api(`/api/admin/queue?status=${state.queueStatus}`)]);
    state.metrics = m; state.queue = q.items || [];
    const n = m.queue?.pending || 0;
    $('#nav-badge').textContent = n; $('#nav-badge-mobile').textContent = n;
    renderReviewStats(); renderQueue();
  } catch (e) { toast(e.message, 'bad'); }
}
function openDrawer(id) {
  api(`/api/admin/queue/${id}`).then(({ item }) => {
    state.selected = item;
    const av = item.ai_verdict || {};
    const s = (label, v) => `<div class="score"><span>${label}</span><div class="bar"><i style="width:${Math.min(100, Number(v) || 0)}%"></i></div><b>${Number(v) || 0}</b></div>`;
    const err = String(item.ingest_error || '');
    const privacyBlocked = /privacy=/.test(err);
    const pageMissing = /找不到页面|not found/i.test(err);
    const failedHelp = privacyBlocked
      ? 'Jwiki 的隐私保护拒绝了这条内容：它被判断为个人或第三方内容，不能直接并入公开页面。请删除个人信息/他人案例后再提交，或直接驳回。'
      : pageMissing
        ? '目标页在健康库里不存在。请重新提交内容，审核时选择一个真实存在的健康库页面（如「血脂与动脉斑块」）。'
        : '入库执行失败。请检查原始错误；多数情况是目标页或内容格式问题。';
    $('#drawer-title').textContent = item.title || '候选详情';
    $('#drawer-body').innerHTML = `
      <div class="source"><b>${esc(item.source_type || 'unknown')}</b> · ${esc(item.published_at || '无日期')}<br>${esc(item.source_url || '手工提交')}<br><span class="muted">${statusName(item.status)} · ${esc(item.submitted_by || '')} · 来源等级 ${esc(item.source_tier || 'D')} · 医学审核 ${esc(item.medical_review_status || 'not_required')}</span></div>
      ${s('可信', av.trust?.score)}${s('价值', av.value?.score)}
      <div class="section"><h4>外部正文</h4><div class="textbox">${esc(item.text || '(无正文)')}</div></div>
      <div class="section"><h4>AI 建议</h4><div class="source">${esc(av.summary || '—')}</div></div>
      ${item.status === 'pending_human' ? `<label class="field-label">通过后的目标页（merge 必填）</label><input id="target-page" value="${esc(item.suggested_page || '')}" placeholder="例如：血脂与动脉斑块">
        ${item.target_kb === 'health' && item.medical_review_status !== 'approved' ? `<div class="error-box"><b>健康库需要医学审核</b><p>当前未完成医学审核，直接点“通过”会被服务端拒绝。请先点“医学审核通过”。</p></div><div class="actions"><button class="soft" data-action="medical_review">医学审核通过</button></div>` : ''}
        <div class="actions"><button class="solid" data-action="approve">通过</button><button class="soft" data-action="reference">仅登记</button><button class="soft danger" data-action="reject">驳回</button><button class="soft" data-action="needs_info">退回补充</button></div>
        <p class="muted" style="font-size:11px;margin-top:10px">通过只改状态，不写知识库。</p>`
        : item.status === 'failed' ? `<div class="error-box"><b>入库失败</b><div class="error-raw">${esc(err || '未记录错误')}</div><p>${esc(failedHelp)}</p></div>
          <div class="actions"><button class="solid" data-action="resubmit">编辑后重新提交</button><button class="soft danger" data-action="failed_reject">驳回关闭</button></div>`
        : `<div class="source">当前状态：<b>${statusName(item.status)}</b>${item.status === 'approved' ? `<br/><span class="muted">已通过，等待独立 worker-ingest 写入生产库。</span><div class="actions"><button class="solid" data-action="ingest">启动入库</button></div>` : ''}</div>`}`;
    $('#drawer').classList.remove('hidden'); $('#backdrop').classList.remove('hidden');
  }).catch((e) => toast(e.message, 'bad'));
}
function closeDrawer() { $('#drawer').classList.add('hidden'); $('#backdrop').classList.add('hidden'); state.selected = null; }
async function decide(action) {
  const c = state.selected; if (!c) return;
  let reason = '';
  if (action === 'reject' || action === 'needs_info') { reason = prompt(action === 'reject' ? '驳回理由（必填）' : '补充说明（必填）') || ''; if (!reason) return; }
  const payload = { action: action === 'reference' ? 'approve' : action, reason, form: action === 'reference' ? 'reference' : undefined };
  if (action === 'approve') { payload.form = 'merge'; payload.targetPage = $('#target-page')?.value.trim(); if (!payload.targetPage) return toast('请填目标页', 'bad'); }
  try { await api(`/api/admin/queue/${c.id}/decision`, { method: 'POST', body: JSON.stringify(payload) }); toast('已提交', 'good'); closeDrawer(); loadReview(); }
  catch (e) { toast(e.message, 'bad'); }
}

function openResubmit(item) {
  closeDrawer();
  openModal();
  $('#ext-url').value = item.source_url || '';
  $('#ext-title').value = item.title || '';
  $('#ext-date').value = item.published_at || '';
  $('#ext-text').value = item.text || '';
  $('#ext-query').value = '';
  $('#ext-results').innerHTML = '';
  toast('请修改正文或目标信息后重新提交；原失败记录会保留', 'good');
}

async function rejectFailed(item) {
  const reason = prompt('驳回理由（必填）') || '';
  if (!reason) return;
  try {
    await api(`/api/admin/queue/${item.id}/decision`, { method: 'POST', body: JSON.stringify({ action: 'reject', reason }) });
    toast('已驳回', 'good'); closeDrawer(); loadReview();
  } catch (e) { toast(e.message, 'bad'); }
}

/* ---------- dashboard ---------- */
function bars(el, obj) {
  const entries = Object.entries(obj || {});
  const max = Math.max(1, ...entries.map(([, v]) => v));
  el.innerHTML = entries.map(([k, v]) => `<div class="bar-row"><span>${esc(k)}</span><div class="bar"><i style="width:${(v / max) * 100}%"></i></div><b>${v}</b></div>`).join('') || '<p class="muted">暂无数据</p>';
}
async function loadDashboard() {
  try {
    const m = await api('/api/admin/metrics'); state.metrics = m;
    $('#dash-kpis').innerHTML = [['今日问答', m.today_queries || 0, 'query_logs'], ['内部命中', pct(m.internal_hit_rate), 'sufficient=true'], ['拒答率', pct(m.refusal_rate), 'REFUSE'], ['P95', `${m.p95_ms || 0} ms`, '最近 2000 条']]
      .map(([l, v, h]) => `<div class="stat"><span>${l}</span><b>${v}</b><small>${h}</small></div>`).join('');
    bars($('#queue-bars'), m.queue);
    $('#top-questions').innerHTML = (m.top_questions || []).map((x) => `<div class="row"><span>${esc(x.q)}</span><b>${x.n}</b></div>`).join('') || '<p class="muted">暂无</p>';
    $('#recent').innerHTML = (m.recent || []).map((x) => `<div class="row"><span>${esc(x.question)}</span><b>${esc(x.latency_ms || 0)}ms</b></div>`).join('') || '<p class="muted">暂无</p>';
  } catch (e) { toast(e.message, 'bad'); }
}

/* ---------- status/account ---------- */
async function loadStatus() {
  try {
    const s = await api('/api/status'); state.status = s;
    const kb = s.kb || {};
    $('#kb-status').innerHTML = `<div><b>${kb.raw ?? '—'}</b><span>raw 素材</span></div><div><b>${kb.wikiPages ?? '—'}</b><span>wiki 页面</span></div><div><b>${Object.keys(kb.byDomain || {}).length}</b><span>领域</span></div><div><b>${kb.reviewPending ?? 0}</b><span>库内待审</span></div>`;
    $('#boundary-list').innerHTML = [['serving 写权限', s.boundaries?.serving_writes ? '开（不合规）' : '关'], ['入库执行器', s.boundaries?.ingest_enabled ? '开' : '关'], ['外部通道', s.boundaries?.external_enabled ? '开' : '关'], ['生成器', s.boundaries?.generator || 'extractive']]
      .map(([k, v]) => `<div class="row"><span>${k}</span><b>${v}</b></div>`).join('');
    loadMembers();
  } catch (e) { toast(e.message, 'bad'); }
}

function renderMembers(users) {
  $('#member-list').innerHTML = users.map((u) => `<div class="member-row">
    <div class="grow"><b>${esc(u.name || u.username)}</b><small>@${esc(u.username)} · ${roleName(u.role)}${u.disabled ? ' · 已停用' : ''}${u.must_change ? ' · 待改密' : ''}</small></div>
    <button class="mini" data-member-reset="${esc(u.id)}">重置密码</button>
    <button class="mini" data-member-toggle="${esc(u.id)}" data-disabled="${u.disabled ? '1' : '0'}">${u.disabled ? '启用' : '停用'}</button>
  </div>`).join('') || '<p class="muted">暂无成员</p>';
}
async function loadMembers() {
  if (state.user?.role !== 'admin') { $('#members-block').classList.add('hidden'); return; }
  try {
    const { items } = await api('/api/admin/users');
    renderMembers(items);
  } catch (e) { toast(e.message, 'bad'); }
}
async function changePassword() {
  const oldPassword = prompt('原密码'); if (!oldPassword) return;
  const newPassword = prompt('新密码（至少 8 位）'); if (!newPassword) return;
  try {
    await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ oldPassword, newPassword }) });
    state.user.must_change = false;
    $('#must-banner').classList.add('hidden');
    toast('密码已修改', 'good');
  } catch (e) { toast(e.message, 'bad'); }
}

/* ---------- modal ---------- */
function openModal() { $('#modal').classList.remove('hidden'); $('#backdrop').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#backdrop').classList.add('hidden'); }
async function searchExternal() {
  const query = $('#ext-query').value.trim();
  if (!query) return toast('先填检索词', 'bad');
  $('#ext-results').innerHTML = '<p class="muted">检索中…</p>';
  try {
    const out = await api('/api/external/search', { method: 'POST', body: JSON.stringify({ query }) });
    $('#ext-results').innerHTML = (out.results || []).map((r, i) => `<button class="search-result" data-search-index="${i}" data-url="${esc(r.url)}" data-title="${esc(r.title)}">
      <b>${esc(r.title)}</b><small>${esc(r.url)}</small>${r.snippet ? `<p>${esc(r.snippet)}</p>` : ''}</button>`).join('') || '<p class="muted">没有结果</p>';
    state.searchResults = out.results || [];
    toast(`已从 ${out.provider} 检索 ${out.results.length} 条`, 'good');
  } catch (e) { $('#ext-results').innerHTML = ''; toast(e.message, 'bad'); }
}
async function autoExternal() {
  const query = $('#ext-query').value.trim();
  if (!query) return toast('先填检索词', 'bad');
  toast('检索并抓取中，稍等…');
  try {
    const out = await api('/api/external/auto', { method: 'POST', body: JSON.stringify({ query, limit: 3 }) });
    toast(`已加入待审 ${out.created.length} 条${out.errors.length ? `，${out.errors.length} 条失败` : ''}`, 'good');
    closeModal(); loadReview();
  } catch (e) { toast(e.message, 'bad'); }
}
async function fetchUrl() {
  const url = $('#ext-url').value.trim(); if (!url) return toast('先填链接', 'bad');
  try {
    const { preview } = await api('/api/external/fetch', { method: 'POST', body: JSON.stringify({ url }) });
    $('#ext-url').value = preview.url || url; $('#ext-title').value = preview.title || '';
    $('#ext-date').value = preview.publishedAt || ''; $('#ext-text').value = preview.text || '';
    toast('已抓取，请核对', 'good');
  } catch (e) { toast(e.message, 'bad'); }
}
async function submitExternal() {
  const body = { url: $('#ext-url').value.trim(), title: $('#ext-title').value.trim(), publishedAt: $('#ext-date').value, text: $('#ext-text').value.trim(), sourceType: 'official' };
  if (!body.text && !body.url) return toast('正文或链接至少填一个', 'bad');
  try { await api('/api/external', { method: 'POST', body: JSON.stringify(body) }); toast('已提交待审', 'good'); closeModal(); loadReview(); }
  catch (e) { toast(e.message, 'bad'); }
}

/* ---------- events ---------- */
$$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
$('#ask-form').addEventListener('submit', (e) => { e.preventDefault(); ask($('#question').value); });
$('#question').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask($('#question').value); } });
$('#chat').addEventListener('click', (e) => {
  const q = e.target.closest('[data-q]'); if (q) return ask(q.dataset.q);
  const retry = e.target.closest('[data-retry]'); if (retry) return ask(retry.dataset.retry);
  const copy = e.target.closest('[data-copy]'); if (copy) { navigator.clipboard?.writeText(copy.closest('.answer')?.innerText || ''); return toast('已复制', 'good'); }
  const rate = e.target.closest('[data-rate]');
  if (rate) api('/api/feedback', { method: 'POST', body: JSON.stringify({ answer_id: rate.dataset.id, rating: rate.dataset.rate }) }).then(() => toast('已记录', 'good')).catch((e) => toast(e.message, 'bad'));
});
$('#new-chat').addEventListener('click', () => { state.chats = []; renderChat(); });
function syncModeOptions() {
  const open = $('#ask-form').classList.contains('options-open');
  const btn = $('#mode-toggle');
  btn.textContent = open ? '收起 ▴' : '选项 ▾';
  btn.setAttribute('aria-expanded', String(open));
}
$('#mode-toggle').addEventListener('click', () => {
  $('#ask-form').classList.toggle('options-open');
  syncModeOptions();
});
syncModeOptions();
function syncStyleBar() {
  $$('#style-bar .style-pill').forEach((b) => b.classList.toggle('active', b.dataset.style === state.style));
}
$('#style-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-style]');
  if (!b) return;
  state.style = STYLE_LABELS[b.dataset.style] ? b.dataset.style : 'standard';
  try { localStorage.setItem('health_agent_style', state.style); } catch {}
  syncStyleBar();
  toast(`回答风格：${STYLE_LABELS[state.style]}`, 'good');
});
syncStyleBar();
$('#refresh-queue').addEventListener('click', loadReview);
$('#queue-filter').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-status]'); if (!b) return;
  $$('#queue-filter button').forEach((x) => x.classList.toggle('active', x === b));
  state.queueStatus = b.dataset.status; loadReview();
});
$('#queue-search').addEventListener('input', renderQueue);
$('#queue').addEventListener('click', (e) => { const c = e.target.closest('[data-id]'); if (c) openDrawer(c.dataset.id); });
$('#open-submit').addEventListener('click', openModal);
$('#modal-close').addEventListener('click', closeModal);
$('#modal-cancel').addEventListener('click', closeModal);
$('#backdrop').addEventListener('click', () => { closeModal(); closeDrawer(); });
$('#fetch-url').addEventListener('click', fetchUrl);
$('#ext-search').addEventListener('click', searchExternal);
$('#ext-auto').addEventListener('click', autoExternal);
$('#ext-results').addEventListener('click', (e) => {
  const b = e.target.closest('[data-search-index]'); if (!b) return;
  $('#ext-url').value = b.dataset.url || '';
  $('#ext-title').value = b.dataset.title || '';
  fetchUrl();
});
$('#ext-submit').addEventListener('click', submitExternal);
$('#drawer-close').addEventListener('click', closeDrawer);
$('#drawer-body').addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  if (b.dataset.action === 'ingest') {
    api(`/api/admin/queue/${state.selected.id}/ingest`, { method: 'POST', body: '{}' })
      .then((r) => {
        if (r?.ok === false) {
          toast(`入库失败：${r.error || 'worker 执行失败'}`, 'bad');
          const id = state.selected.id;
          closeDrawer();
          setTimeout(() => { loadReview(); openDrawer(id); }, 800);
          return;
        }
        toast('已触发 worker-ingest', 'good'); closeDrawer(); setTimeout(loadReview, 1200);
      })
      .catch((err) => toast(err.message, 'bad'));
    return;
  }
  if (b.dataset.action === 'resubmit') { openResubmit(state.selected); return; }
  if (b.dataset.action === 'failed_reject') { rejectFailed(state.selected); return; }
  if (b.dataset.action === 'medical_review') {
    const note = prompt('医学审核意见（可写来源/结论/限制）') || '';
    api(`/api/admin/queue/${state.selected.id}/medical-review`, { method: 'POST', body: JSON.stringify({ note }) })
      .then(() => { toast('医学审核已记录', 'good'); const id = state.selected.id; closeDrawer(); openDrawer(id); })
      .catch((err) => toast(err.message, 'bad'));
    return;
  }
  decide(b.dataset.action);
});
$('#logout').addEventListener('click', async () => { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); location.href = '/login'; });
$('#change-password').addEventListener('click', changePassword);
$('#banner-password').addEventListener('click', changePassword);
$('#member-create').addEventListener('click', async () => {
  const body = {
    username: $('#member-username').value.trim(), name: $('#member-name').value.trim(),
    role: $('#member-role').value, password: $('#member-password').value,
  };
  if (!body.username || !body.password) return toast('账号和初始密码必填', 'bad');
  try {
    await api('/api/admin/users', { method: 'POST', body: JSON.stringify(body) });
    ['#member-username', '#member-name', '#member-password'].forEach((id) => { $(id).value = ''; });
    toast('成员已添加', 'good'); loadMembers();
  } catch (e) { toast(e.message, 'bad'); }
});
$('#member-list').addEventListener('click', async (e) => {
  const reset = e.target.closest('[data-member-reset]');
  const toggle = e.target.closest('[data-member-toggle]');
  try {
    if (reset) {
      const password = prompt('新密码（至少 8 位）'); if (!password) return;
      await api(`/api/admin/users/${reset.dataset.memberReset}`, { method: 'PATCH', body: JSON.stringify({ password }) });
      toast('密码已重置', 'good');
    }
    if (toggle) {
      await api(`/api/admin/users/${toggle.dataset.memberToggle}`, { method: 'PATCH', body: JSON.stringify({ disabled: toggle.dataset.disabled !== '1' }) });
      toast('状态已更新', 'good');
    }
    loadMembers();
  } catch (e2) { toast(e2.message, 'bad'); }
});

async function loadKbs() {
  try {
    const d = await api('/api/kbs');
    const opts = ['<option value="all">全部知识库</option>', ...(d.items || []).map((k) => `<option value="${esc(k.id)}">${esc(k.name)}${k.primary ? '（默认）' : ''}</option>`)];
    $('#kb-select').innerHTML = opts.join('');
    $('#kb-select').value = d.primary || 'primary';
  } catch { /* 单库或接口未启用时保持默认 */ }
}

async function boot() {
  let me;
  try { me = await fetch('/api/auth/me', { credentials: 'same-origin' }).then((r) => r.json()); } catch { location.href = '/login'; return; }
  if (!me.user) { location.href = '/login'; return; }
  state.user = me.user; renderIdentity();
  await loadKbs();
  const initial = location.hash.replace('#', '');
  setView(['ask', 'review', 'dashboard', 'status'].includes(initial) ? initial : 'ask');
  renderChat();
  const q = new URLSearchParams(location.search).get('q');
  if (q) setTimeout(() => ask(q), 80);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();
