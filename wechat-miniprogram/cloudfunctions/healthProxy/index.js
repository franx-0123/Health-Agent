const http = require('http');
const https = require('https');

const BASE = process.env.HEALTH_AGENT_BASE || 'http://101.42.44.195:8787';

function call(path, method, data, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE);
    const body = data ? JSON.stringify(data) : '';
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method,
      timeout: 60000,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode || 502, body: raw ? JSON.parse(raw) : {} });
        } catch {
          resolve({ status: res.statusCode || 502, body: { error: `上游返回非 JSON（HTTP ${res.statusCode}）` } });
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('上游请求超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function main(event = {}) {
  const action = String(event.action || 'ask');
  try {
    let r;
    if (action === 'login') {
      r = await call('/api/auth/login', 'POST', { username: event.username, password: event.password }, '');
    } else if (action === 'logout') {
      r = await call('/api/auth/logout', 'POST', {}, event.token || '');
    } else if (action === 'kbs') {
      r = await call('/api/kbs', 'GET', null, event.token || '');
    } else if (action === 'ask') {
      r = await call('/api/ask', 'POST', {
        question: event.question,
        kb: event.kb || 'primary',
        deep: true,
        channel: 'wechat-miniprogram',
        style: event.style || 'standard'
      }, event.token || '');
    } else {
      return { ok: false, status: 400, error: `unknown action: ${action}` };
    }
    if (r.status >= 200 && r.status < 300) return { ok: true, status: r.status, data: r.body };
    return {
      ok: false,
      status: r.status,
      error: r.body.detail || r.body.error || `上游 HTTP ${r.status}`,
      code: r.body.code,
      must_change: Boolean(r.body.must_change),
    };
  } catch (e) {
    return { ok: false, status: 502, error: `healthProxy 连接上游失败：${e.message || e}` };
  }
}

exports.main = main;
