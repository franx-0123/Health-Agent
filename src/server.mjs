import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadConfig, ROOT } from './config.mjs';
import { KbRegistry } from './kb-registry.mjs';
import { decide } from './policy.mjs';
import { answerQuestion } from './answer.mjs';
import { Store } from './store.mjs';
import { ReviewService } from './external.mjs';
import { DshHeadlessGenerator } from './generator.mjs';
import { fetchExternalUrl } from './fetcher.mjs';
import { searchWeb } from './search.mjs';
import { feishuChallenge, feishuMessage, replyFeishu } from './feishu.mjs';
import { AuthService } from './auth.mjs';
import { assessHealthQuestion } from './health-safety.mjs';
import { normalizeStyle } from './answer-styles.mjs';

const execFileAsync = promisify(execFile);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.apk': 'application/vnd.android.package-archive',
};

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj, null, 2));
}

function body(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', (c) => { buf += c; if (buf.length > 2e6) reject(new Error('body too large')); });
    req.on('end', () => { try { resolve(buf ? JSON.parse(buf) : {}); } catch { reject(new Error('invalid json')); } });
    req.on('error', reject);
  });
}

function identity(req, auth) {
  return auth.userFromRequest(req) || null;
}

function clientIp(req, config) {
  if (config.trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return req.socket.remoteAddress || 'local';
}

function isHttps(req, config) {
  return Boolean(req.socket.encrypted || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https'));
}

const RATE = new Map();
function allowRate(scope, key, limit) {
  const now = Date.now();
  const mapKey = `${scope}:${key}`;
  const rec = RATE.get(mapKey) || { count: 0, reset: now + 60_000 };
  if (now > rec.reset) { rec.count = 0; rec.reset = now + 60_000; }
  if (rec.count >= limit) return false;
  rec.count += 1;
  RATE.set(mapKey, rec);
  return true;
}

function adminOnly(req, auth, roles = ['reviewer', 'medical_reviewer', 'admin']) {
  return auth.roleAllows(identity(req, auth), roles);
}

function serveStatic(req, res, url) {
  const rel = url.pathname === '/' ? 'index.html' : url.pathname === '/login' ? 'login.html' : url.pathname.replace(/^\/+/, '');
  const file = path.resolve(path.join(ROOT, 'public', rel));
  const root = path.resolve(path.join(ROOT, 'public'));
  if (!file.startsWith(root + path.sep) && file !== path.join(root, 'index.html') && file !== path.join(root, 'login.html')) return false;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
  return true;
}

export function createApp(options = {}) {
  const config = { ...loadConfig(), ...options };
  const jwiki = options.jwiki || new KbRegistry(config);
  const store = options.store || new Store(config.dataDir);
  const auth = options.auth || new AuthService({
    dataDir: config.dataDir,
    adminPassword: config.adminPassword,
    reviewerPassword: config.reviewerPassword,
    userPassword: config.userPassword,
  });
  const generator = options.generator || (config.generator === 'dsh'
    ? new DshHeadlessGenerator({ bin: config.dshBin, profile: config.dshProfile, timeoutMs: 120000 })
    : null);
  const review = options.review || new ReviewService({ store, jwiki, ingestFn: options.ingestFn || null });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    try {
      // 安全响应头（Helios XSS/安全基线；CSP 禁止内联脚本与外部脚本）
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
      if (isHttps(req, config)) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

      // 初始/重置密码后，除改密、退出、查看身份外，服务端强制先改密。
      const protectedAuthPaths = ['/api/auth/login', '/api/auth/logout', '/api/auth/me', '/api/auth/password', '/api/feishu/events'];
      if (url.pathname.startsWith('/api/') && !protectedAuthPaths.includes(url.pathname)) {
        const current = identity(req, auth);
        if (current?.must_change) return json(res, 403, { error: 'password change required', must_change: true });
      }

      if (req.method === 'GET' && url.pathname === '/') {
        if (!identity(req, auth)) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        return serveStatic(req, res, url) || json(res, 404, { error: 'not found' });
      }
      if (req.method === 'GET' && url.pathname === '/login') {
        if (identity(req, auth)) { res.writeHead(302, { location: '/' }); res.end(); return; }
        return serveStatic(req, res, url) || json(res, 404, { error: 'not found' });
      }
      if (req.method === 'POST' && url.pathname === '/api/auth/login') {
        const b = await body(req);
        try {
          const { token, user } = auth.login(b.username, b.password, clientIp(req, config));
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'set-cookie': auth.cookieHeader(token, { secure: isHttps(req, config) }), 'cache-control': 'no-store' });
          // token 供原生/小程序客户端使用（Authorization: Bearer）；Web 继续用 HttpOnly Cookie。
          res.end(JSON.stringify({ ok: true, user, token }));
        } catch (e) {
          return json(res, 401, { error: String(e.message || e) });
        }
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
        auth.logout(auth.tokenFromRequest(req));
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'set-cookie': auth.clearCookie({ secure: isHttps(req, config) }), 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/auth/me') {
        const u = identity(req, auth);
        if (!u) return json(res, 401, { error: 'unauthorized' });
        return json(res, 200, { user: auth.publicUser(u) });
      }
      if (req.method === 'POST' && url.pathname === '/api/auth/password') {
        const u = identity(req, auth);
        if (!u) return json(res, 401, { error: 'unauthorized' });
        const b = await body(req);
        try {
          const updated = auth.changePassword(u.id, b.oldPassword, b.newPassword, auth.tokenFromRequest(req));
          return json(res, 200, { ok: true, user: updated });
        } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/feishu/events') {
        const b = await body(req);
        try {
          const challenge = feishuChallenge(b, config);
          if (challenge !== null) return json(res, 200, { challenge });
          if (config.feishuVerificationToken && (b.header?.token || b.token) !== config.feishuVerificationToken) {
            return json(res, 403, { error: 'feishu token mismatch' });
          }
          const msg = feishuMessage(b);
          if (!msg) return json(res, 200, { code: 0 });
          json(res, 200, { code: 0 });
          setImmediate(async () => {
            try {
              const result = await jwiki.query(msg.text, { k: 20, kb: 'primary' });
              const decision = decide({ question: msg.text, result, flags: {}, maxQueryChars: config.maxQueryChars });
              const answer = await answerQuestion({ question: msg.text, result, decision, client: jwiki, channel: 'feishu' });
              const cites = (answer.sections || []).flatMap((s) => (s.items || []).flatMap((i) => i.citations || []));
              const text = [answer.summary, ...cites.slice(0, 3).map((c) => `· ${c.raw_id}「${c.quote}」`), '（Health Agent，请核对引用；不替代医生）'].join('\n');
              await replyFeishu(msg.messageId, text.slice(0, 1800), config);
            } catch (e) { console.error('[feishu]', e.message); }
          });
          return;
        } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
      }
      if (req.method === 'GET' && url.pathname === '/api/health') {
        const status = await jwiki.status().catch((e) => ({ error: String(e.message || e) }));
        return json(res, 200, { ok: true, service: 'health-agent', version: '1.2.0', jwiki: status });
      }
      if (req.method === 'GET' && url.pathname === '/api/kbs') {
        if (!identity(req, auth)) return json(res, 401, { error: 'unauthorized' });
        if (typeof jwiki.describe === 'function') return json(res, 200, { items: jwiki.describe(), primary: config.primaryKbId });
        return json(res, 200, { items: [{ id: config.primaryKbId, name: 'Jwiki 知识库', primary: true }], primary: config.primaryKbId });
      }
      if (req.method === 'GET' && url.pathname === '/api/status') {
        if (!identity(req, auth)) return json(res, 401, { error: 'unauthorized' });
        const status = await jwiki.status().catch((e) => ({ error: String(e.message || e) }));
        return json(res, 200, {
          ok: true, service: 'health-agent', version: '1.2.0',
          kb: status,
          boundaries: {
            serving_writes: false,
            ingest_enabled: config.ingestEnabled,
            external_enabled: config.externalEnabled,
            generator: config.generator,
            dsh_bin: config.dshBin,
          },
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/ask') {
        const user = identity(req, auth);
        if (!user) return json(res, 401, { error: 'unauthorized' });
        if (!allowRate('ask', user.id, config.rateAskPerMin)) return json(res, 429, { error: 'rate limit exceeded', detail: '请稍后再试' });
        const b = await body(req);
        const question = String(b.question || '').trim();
        if (!question) return json(res, 400, { error: 'question required' });
        const started = Date.now();
        let result;
        try { result = await jwiki.query(question, { k: 20, kb: b.kb || 'primary' }); }
        catch (e) { return json(res, 502, { error: 'jwiki unavailable', detail: String(e.message || e) }); }
        let decision = decide({ question, result, flags: { manualExternal: Boolean(b.manualExternal), externalEnabled: config.externalEnabled }, maxQueryChars: config.maxQueryChars });
        let externalCandidates = [];
        let externalFallbackNote = '';
        // 知识库没有可用依据（GAP/SCOPE）时自动联网检索；健康红旗/用药边界不触发联网。
        const wantsExternal = decision.decision === 'EXTERNAL_ONLY'
          || decision.decision === 'BOTH'
          || (decision.decision === 'REFUSE' && ['GAP', 'SCOPE'].includes(decision.refusal_reason));
        const weakInternal = decision.decision === 'INTERNAL_ONLY'
          && Boolean(result?.weak_evidence)
          && ['H0', 'H1'].includes(decision.h);
        if (config.externalEnabled && (wantsExternal || weakInternal) && !assessHealthQuestion(question).block) {
          try {
            // 年份单独保留会让搜索引擎只抓“2026年”页面；把年份从检索词里拿掉，
            // 保留原始问题给用户，结果仍由外部来源卡片标注日期。
            const searchQuery = String(question).replace(/20\d{2}\s*年?/g, ' ').trim() || question;
            const searched = await searchWeb(searchQuery, { limit: 3 });
            const fetched = await Promise.all((searched.results || []).slice(0, 3).map(async (r) => {
              try {
                const p = await fetchExternalUrl(r.url, { timeout: 8000, maxBytes: 200000 });
                return { url: p.url || r.url, title: p.title || r.title, text: p.text || r.snippet || '', publishedAt: p.publishedAt || '' };
              } catch {
                return { url: r.url, title: r.title, text: r.snippet || '', publishedAt: '' };
              }
            }));
            externalCandidates = fetched.filter((x) => x.url).map((x, i) => ({
              title: x.title || x.url,
              url: x.url,
              summary: String(x.text || '').replace(/\s+/g, ' ').slice(0, 500),
              published_at: x.publishedAt || '',
              date_unknown: !x.publishedAt,
              source_type: 'media',
              relevance: i === 0 ? 4 : 3,
              conflict: false,
            }));
            if (externalCandidates.length) {
              decision = weakInternal
                ? {
                  ...decision,
                  id: 'D5',
                  decision: 'BOTH',
                  triggers: [...new Set([...(decision.triggers || []), 'E6'])],
                  reasons: ['弱证据，自动补充联网检索'],
                }
                : {
                  ...decision,
                  id: 'D6',
                  decision: 'EXTERNAL_ONLY',
                  refusal_reason: null,
                  triggers: [...new Set([...(decision.triggers || []), 'E6'])],
                  reasons: ['内部无可用依据，自动联网检索'],
                };
            } else {
              externalFallbackNote = '联网检索没有返回可用结果';
            }
          } catch (e) {
            externalFallbackNote = `联网检索失败：${String(e.message || e).slice(0, 120)}`;
          }
        }
        // 用户要求问答界面全部由 DSH 生成：只要服务端配置了 DSH generator，
        // 就强制走 DSH；b.deep 仅保留给旧客户端兼容，不再降级为抽取式。
        const deep = Boolean(generator);
        const style = normalizeStyle(b.style);
        const answer = await answerQuestion({
          question, result, decision, client: jwiki, externalCandidates,
          channel: b.channel || 'web', generator, deep, style,
        });
        if (externalFallbackNote) answer.warnings = [...(answer.warnings || []), externalFallbackNote];
        const row = {
          ts: new Date().toISOString(),
          query_id: answer.answer_id,
          user_id: user.id,
          channel: b.channel || 'web',
          question,
          retrieval: answer.retrieval,
          decision: answer.decision,
          decision_id: decision.id,
          refusal_reason: answer.refusal_reason,
          citations: (answer.sections || []).flatMap((s) => (s.items || []).flatMap((i) => i.citations || [])).length,
          external_ratio: answer.external?.triggered ? 1 : 0,
          latency_ms: Date.now() - started,
          generator: answer.meta?.generator || 'extractive',
          gate: answer._gate ? { pass: answer._gate.pass, errors: answer._gate.errors } : null,
        };
        store.appendLog(row);
        const out = { ...answer, gate: answer._gate };
        delete out._question;
        return json(res, 200, out);
      }
      if (req.method === 'POST' && url.pathname === '/api/feedback') {
        const user = identity(req, auth);
        if (!user) return json(res, 401, { error: 'unauthorized' });
        const b = await body(req);
        store.addFeedback({ ...b, user_id: user.id, ts: new Date().toISOString() });
        return json(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/external/search') {
        const user = identity(req, auth);
        if (!user) return json(res, 401, { error: 'unauthorized' });
        if (!allowRate('external', user.id, config.rateExternalPerMin)) return json(res, 429, { error: 'rate limit exceeded', detail: '外部检索过于频繁，请稍后再试' });
        const b = await body(req);
        try {
          const out = await searchWeb(b.query, { limit: Math.min(8, Math.max(1, Number(b.limit) || 5)) });
          return json(res, 200, out);
        } catch (e) {
          return json(res, 502, { error: 'search failed', detail: String(e.message || e) });
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/external/auto') {
        const user = identity(req, auth);
        if (!user) return json(res, 401, { error: 'unauthorized' });
        if (!allowRate('external', user.id, config.rateExternalPerMin)) return json(res, 429, { error: 'rate limit exceeded', detail: '外部检索过于频繁，请稍后再试' });
        const b = await body(req);
        try {
          const searched = await searchWeb(b.query, { limit: Math.min(5, Math.max(1, Number(b.limit) || 3)) });
          const created = [];
          const errors = [];
          for (const r of searched.results) {
            try {
              const preview = await fetchExternalUrl(r.url);
              const c = await review.submit({
                url: preview.url || r.url,
                title: preview.title || r.title,
                text: preview.text || r.snippet || '',
                publishedAt: preview.publishedAt || '',
                sourceType: 'official',
                submittedBy: user.id,
                targetKb: config.primaryKbId,
              });
              created.push({ id: c.id, title: c.title, status: c.status });
            } catch (e) {
              // 目标站反爬 403 时，用搜索结果摘要先入待审，不由 AI 直接当正文
              try {
                if (String(r.snippet || '').length >= 30) {
                  const c = await review.submit({
                    url: r.url, title: r.title, text: r.snippet,
                    publishedAt: '', sourceType: 'official', submittedBy: user.id,
                    targetKb: config.primaryKbId,
                  });
                  created.push({ id: c.id, title: c.title, status: c.status, via: 'snippet' });
                } else {
                  errors.push({ url: r.url, error: String(e.message || e).slice(0, 160) });
                }
              } catch (e2) { errors.push({ url: r.url, error: String(e2.message || e2).slice(0, 160) }); }
            }
          }
          return json(res, 200, { query: b.query, provider: searched.provider, created, errors });
        } catch (e) {
          return json(res, 502, { error: 'auto search failed', detail: String(e.message || e) });
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/external/fetch') {
        const user = identity(req, auth);
        if (!user) return json(res, 401, { error: 'unauthorized' });
        if (!allowRate('external', user.id, config.rateExternalPerMin)) return json(res, 429, { error: 'rate limit exceeded', detail: '外部抓取过于频繁，请稍后再试' });
        const b = await body(req);
        if (!b.url) return json(res, 400, { error: 'url required' });
        try {
          const preview = await fetchExternalUrl(String(b.url));
          return json(res, 200, { preview });
        } catch (e) {
          return json(res, 400, { error: 'fetch failed', detail: String(e.message || e) });
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/external') {
        const user = identity(req, auth);
        if (!user) return json(res, 401, { error: 'unauthorized' });
        const b = await body(req);
        const c = await review.submit({
          url: b.url, title: b.title, text: b.text, sourceType: b.sourceType,
          publishedAt: b.publishedAt, submittedBy: user.id, targetKb: b.kb || config.primaryKbId,
        });
        return json(res, 201, { id: c.id, status: c.status, ai: c.ai_verdict });
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/users') {
        if (!adminOnly(req, auth, ['admin'])) return json(res, 403, { error: 'admin required' });
        return json(res, 200, { items: auth.listUsers() });
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/users') {
        if (!adminOnly(req, auth, ['admin'])) return json(res, 403, { error: 'admin required' });
        const b = await body(req);
        try {
          const user = auth.createUser({ username: b.username, name: b.name, role: b.role, password: b.password });
          return json(res, 201, { user });
        } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
      }
      if (req.method === 'PATCH' && url.pathname.startsWith('/api/admin/users/')) {
        const me = identity(req, auth);
        if (!me || me.role !== 'admin') return json(res, 403, { error: 'admin required' });
        const id = url.pathname.split('/')[4];
        const b = await body(req);
        if (id === me.id && (b.disabled || (b.role && b.role !== 'admin'))) return json(res, 400, { error: '不能停用或降级当前账号' });
        const users = auth.listUsers();
        const target = users.find((u) => u.id === id);
        if (!target) return json(res, 404, { error: 'not found' });
        const activeAdmins = users.filter((u) => u.role === 'admin' && !u.disabled);
        if (target.role === 'admin' && (b.disabled || (b.role && b.role !== 'admin')) && activeAdmins.length <= 1) {
          return json(res, 400, { error: '至少保留一个管理员' });
        }
        try {
          const user = auth.updateUser(id, { name: b.name, role: b.role, disabled: b.disabled, password: b.password, must_change: b.must_change });
          return json(res, 200, { user });
        } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/admin/queue/') && url.pathname.endsWith('/events')) {
        if (!adminOnly(req, auth)) return json(res, 403, { error: 'forbidden' });
        const id = url.pathname.split('/')[4];
        const events = store.events().items.filter((x) => x.candidate_id === id);
        return json(res, 200, { items: events });
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/admin/queue/')) {
        if (!adminOnly(req, auth)) return json(res, 403, { error: 'forbidden' });
        const id = url.pathname.split('/')[4];
        const c = review.get(id);
        if (!c) return json(res, 404, { error: 'not found' });
        return json(res, 200, { item: c });
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/queue') {
        if (!adminOnly(req, auth)) return json(res, 403, { error: 'forbidden' });
        const status = url.searchParams.get('status') || 'pending_human';
        return json(res, 200, { items: review.list({ status }) });
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/admin/queue/')) {
        if (!adminOnly(req, auth)) return json(res, 403, { error: 'forbidden' });
        const parts = url.pathname.split('/');
        const id = parts[4];
        const op = parts[5];
        const b = await body(req);
        if (op === 'medical-review') {
          const user = identity(req, auth);
          if (!user || !['admin', 'medical_reviewer'].includes(user.role)) return json(res, 403, { error: 'medical_reviewer/admin required' });
          try {
            const c = review.medicalReview(id, { operator: user.id, note: b.note || '' });
            return json(res, 200, { id: c.id, medical_review_status: c.medical_review_status });
          } catch (e) { return json(res, 409, { error: String(e.message || e) }); }
        }
        if (op === 'decision') {
          const user = identity(req, auth);
          if (!user || !['admin', 'reviewer', 'medical_reviewer'].includes(user.role)) return json(res, 403, { error: 'reviewer/admin required' });
          const c = review.decide(id, { ...b, operator: user.id });
          return json(res, 200, { id: c.id, status: c.status });
        }
        if (op === 'ingest') {
          const user = identity(req, auth);
          if (!user || user.role !== 'admin') return json(res, 403, { error: 'admin required' });
          if (!config.ingestEnabled) return json(res, 503, { error: 'ingest disabled', detail: 'worker-ingest not configured; serving never writes KB' });
          const candidate = review.get(id);
          if (!candidate) return json(res, 404, { error: 'not found' });
          if (candidate.status !== 'approved') return json(res, 409, { error: `candidate is ${candidate.status}, must be approved` });
          try {
            // serving 不写库：只触发独立 systemd worker（单写者）执行 approved 队列
            const out = await execFileAsync('systemctl', ['start', 'health-agent-worker.service'], { timeout: 120000, maxBuffer: 1024 * 1024 });
            return json(res, 202, { ok: true, note: 'worker-ingest triggered', stdout: String(out.stdout || '').slice(0, 500) });
          } catch (e) {
            // worker 是 oneshot：有候选失败时 systemd 会返回 exit 1。
            // 这不是“没触发”，要把候选的原始失败原因返回给页面。
            const after = review.get(id);
            if (after?.status === 'failed') {
              return json(res, 200, {
                ok: false,
                status: 'failed',
                error: after.ingest_error || String(e.stderr || e.message || e).slice(0, 1000),
                failed_count: review.list({ status: 'failed' }).length,
                note: 'worker-ingest 已执行，但该候选失败；请看原始错误并编辑后重新提交',
              });
            }
            return json(res, 409, { error: String(e.message || e) });
          }
        }
        return json(res, 404, { error: 'not found' });
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/metrics') {
        if (!adminOnly(req, auth)) return json(res, 403, { error: 'forbidden' });
        const logs = store.logs(2000);
        const total = logs.length;
        const sufficient = logs.filter((x) => x.retrieval?.sufficient).length;
        const refuse = logs.filter((x) => x.decision === 'REFUSE').length;
        const external = logs.filter((x) => x.external_ratio).length;
        const lat = logs.map((x) => x.latency_ms || 0).sort((a, b) => a - b);
        const candidates = store.candidates().items;
        const byStatus = candidates.reduce((a, c) => ((a[c.status] = (a[c.status] || 0) + 1), a), {});
        const byForm = candidates.reduce((a, c) => ((a[c.suggested_form || 'unknown'] = (a[c.suggested_form || 'unknown'] || 0) + 1), a), {});
        const today = new Date().toISOString().slice(0, 10);
        const todayLogs = logs.filter((x) => String(x.ts || '').startsWith(today));
        const questions = new Map();
        for (const x of logs) questions.set(x.question, (questions.get(x.question) || 0) + 1);
        return json(res, 200, {
          total, internal_hit_rate: total ? +(sufficient / total).toFixed(3) : 0,
          refusal_rate: total ? +(refuse / total).toFixed(3) : 0,
          external_ratio: total ? +(external / total).toFixed(3) : 0,
          p50_ms: lat.length ? lat[Math.floor(lat.length * 0.5)] : 0,
          p95_ms: lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : 0,
          today_queries: todayLogs.length,
          queue: {
            pending: byStatus.pending_human || 0,
            approved: byStatus.approved || 0,
            published: byStatus.published || 0,
            rejected: byStatus.rejected || 0,
            registered: byStatus.registered || 0,
            failed: byStatus.failed || 0,
          },
          by_form: byForm,
          top_questions: [...questions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([q, n]) => ({ q, n })),
          recent: logs.slice(-6).reverse().map((x) => ({ ts: x.ts, question: x.question, decision: x.decision, latency_ms: x.latency_ms, generator: x.generator })),
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/logs') {
        if (!adminOnly(req, auth, ['admin'])) return json(res, 403, { error: 'admin required' });
        return json(res, 200, { items: store.logs(Number(url.searchParams.get('limit') || 100)) });
      }
      if (req.method === 'GET' && serveStatic(req, res, url)) return;
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      return json(res, 500, { error: String(e.message || e) });
    }
  });
  return { server, config, jwiki, store, review };
}

export function start(options = {}) {
  const app = createApp(options);
  app.server.listen(app.config.port, app.config.host, () => {
    console.log(`health-agent http://${app.config.host}:${app.config.port}  kb=${app.config.kbRoot}`);
  });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  start();
}
