/**
 * 飞书自建应用事件入口的辅助函数。
 * 只负责验证事件、换 tenant_access_token、回复消息；业务问答由 server 回调。
 */
let tokenCache = { token: '', exp: 0 };

async function tenantToken(cfg) {
  if (!cfg.feishuAppId || !cfg.feishuAppSecret) throw new Error('feishu app credentials missing');
  if (tokenCache.token && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;
  const r = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app_id: cfg.feishuAppId, app_secret: cfg.feishuAppSecret }),
    signal: AbortSignal.timeout(10000),
  });
  const d = await r.json();
  if (!r.ok || d.code !== 0 || !d.tenant_access_token) throw new Error(`feishu token: ${d.msg || r.status}`);
  tokenCache = { token: d.tenant_access_token, exp: Date.now() + (Number(d.expire) || 7200) * 1000 };
  return tokenCache.token;
}

export function feishuChallenge(body, cfg) {
  if (!body || body.type !== 'url_verification') return null;
  if (cfg.feishuVerificationToken && body.token !== cfg.feishuVerificationToken) throw new Error('feishu verification token mismatch');
  return body.challenge || '';
}

export function feishuMessage(body) {
  const event = body?.event || {};
  const msg = event.message || {};
  if (!msg.message_id) return null;
  let text = '';
  try { text = JSON.parse(msg.content || '{}').text || ''; } catch { /* ignore */ }
  return { messageId: msg.message_id, chatId: msg.chat_id || '', text: String(text).trim(), sender: event.sender?.sender_id?.open_id || '' };
}

export async function replyFeishu(messageId, text, cfg) {
  const token = await tenantToken(cfg);
  const r = await fetch(`https://open.feishu.cn/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/reply`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ msg_type: 'text', content: JSON.stringify({ text }) }),
    signal: AbortSignal.timeout(10000),
  });
  const d = await r.json();
  if (!r.ok || d.code !== 0) throw new Error(`feishu reply: ${d.msg || r.status}`);
  return d;
}
