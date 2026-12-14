import readline from 'node:readline';

const BASE = (process.env.HEALTH_AGENT_BASE || 'http://10.14.35.75:8787').replace(/\/$/, '');
const USER = process.env.HEALTH_AGENT_USER || '';
const PASS = process.env.HEALTH_AGENT_PASSWORD || '';
let cookie = '';

const TOOLS = [
  {
    name: 'kb_list',
    description: '列出 Health Agent 可用知识库（id/name/是否默认）',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'kb_query',
    description: '向远程 Health Agent 检索并回答；返回摘要、引用、决策与拒答原因',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '问题' },
        kb: { type: 'string', description: '知识库 id，或 all；默认 primary' },
      },
      required: ['query'],
    },
  },
  {
    name: 'kb_answer',
    description: '与 kb_query 相同，保留给不同客户端命名习惯',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        kb: { type: 'string', description: '知识库 id，或 all；默认 primary' },
      },
      required: ['question'],
    },
  },
];

async function login() {
  if (!USER || !PASS) throw new Error('HEALTH_AGENT_USER / HEALTH_AGENT_PASSWORD required');
  if (cookie) return;
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASS }),
  });
  if (!r.ok) throw new Error(`login failed: HTTP ${r.status}`);
  const sc = r.headers.getSetCookie?.() || [];
  const raw = sc.find((x) => x.startsWith('jwiki_session=')) || r.headers.get('set-cookie') || '';
  cookie = raw.split(';')[0];
  if (!cookie) throw new Error('login failed: no session cookie');
}

async function ask(question, kb = 'primary') {
  await login();
  const r = await fetch(`${BASE}/api/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ question, kb, deep: false }),
  });
  if (!r.ok) throw new Error(`ask failed: HTTP ${r.status}`);
  return r.json();
}

async function callTool(name, args = {}) {
  if (name === 'kb_list') {
    await login();
    const r = await fetch(`${BASE}/api/kbs`, { headers: { cookie } });
    if (!r.ok) throw new Error(`kbs failed: HTTP ${r.status}`);
    return { content: [{ type: 'text', text: JSON.stringify(await r.json()) }] };
  }
  if (name === 'kb_query') return { content: [{ type: 'text', text: JSON.stringify(await ask(args.query, args.kb || 'primary')) }] };
  if (name === 'kb_answer') return { content: [{ type: 'text', text: JSON.stringify(await ask(args.question, args.kb || 'primary')) }] };
  throw new Error(`unknown tool: ${name}`);
}

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

async function handle(msg) {
  if (!msg || msg.jsonrpc !== '2.0') return;
  const id = msg.id;
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'health-agent-remote', version: '1.0.0' } } });
    return;
  }
  if (msg.method === 'notifications/initialized') return;
  if (msg.method === 'tools/list') { send({ jsonrpc: '2.0', id, result: { tools: TOOLS } }); return; }
  if (msg.method === 'tools/call') {
    try {
      const out = await callTool(msg.params?.name, msg.params?.arguments || {});
      send({ jsonrpc: '2.0', id, result: out });
    } catch (e) {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: String(e.message || e) } });
    }
    return;
  }
  send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${msg.method}` } });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  try { handle(JSON.parse(line)); } catch (e) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
});
