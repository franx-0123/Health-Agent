import readline from 'node:readline';
import { loadConfig } from './config.mjs';
import { KbRegistry } from './kb-registry.mjs';
import { decide } from './policy.mjs';
import { answerQuestion } from './answer.mjs';
import { searchWeb } from './search.mjs';

const config = loadConfig();
const registry = new KbRegistry(config);

const TOOLS = [
  {
    name: 'kb_list',
    description: '列出 Health Agent 可用的知识库（id/name/是否默认）',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'kb_query',
    description: '在指定知识库或全部知识库检索页面；返回候选页面与 sufficient 标记',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索问题' },
        kb: { type: 'string', description: '知识库 id，或 all；默认 primary' },
        k: { type: 'number', description: '返回页数，默认 10' },
      },
      required: ['query'],
    },
  },
  {
    name: 'kb_answer',
    description: '按 Health Agent 同一套答案门回答：必须带逐字引用；没依据会 REFUSE',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        kb: { type: 'string', description: '知识库 id，或 all' },
        deep: { type: 'boolean', description: '是否使用 DSH 深度生成' },
      },
      required: ['question'],
    },
  },
  {
    name: 'external_search',
    description: '外部公开资料检索（Bing RSS / DuckDuckGo），结果只用于候选审核，不直接入库',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'number' } },
      required: ['query'],
    },
  },
];

async function callTool(name, args = {}) {
  if (name === 'kb_list') return { content: [{ type: 'text', text: JSON.stringify(registry.describe()) }] };
  if (name === 'kb_query') {
    const r = await registry.query(args.query, { kb: args.kb || 'primary', k: Number(args.k) || 10 });
    return { content: [{ type: 'text', text: JSON.stringify({ sufficient: r.sufficient, weak: r.weak_evidence, pages: r.pages, kb_scope: r.kb_scope }) }] };
  }
  if (name === 'kb_answer') {
    const result = await registry.query(args.question, { kb: args.kb || 'primary', k: 20 });
    const decision = decide({ question: args.question, result, flags: {}, maxQueryChars: config.maxQueryChars });
    const answer = await answerQuestion({ question: args.question, result, decision, client: registry, deep: Boolean(args.deep) });
    return { content: [{ type: 'text', text: JSON.stringify({ answer, decision: decision.id, gate: answer._gate || null }) }] };
  }
  if (name === 'external_search') {
    const out = await searchWeb(args.query, { limit: Number(args.limit) || 5 });
    return { content: [{ type: 'text', text: JSON.stringify(out) }] };
  }
  throw new Error(`unknown tool: ${name}`);
}

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

async function handle(msg) {
  if (!msg || msg.jsonrpc !== '2.0') return;
  const id = msg.id;
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'health-agent', version: '1.0.0' } } });
    return;
  }
  if (msg.method === 'notifications/initialized') return;
  if (msg.method === 'tools/list') { send({ jsonrpc: '2.0', id, result: { tools: TOOLS } }); return; }
  if (msg.method === 'tools/call') {
    try {
      const out = await callTool(msg.params?.name, msg.params?.arguments || {});
      send({ jsonrpc: '2.0', id, result: out });
    } catch (e) { send({ jsonrpc: '2.0', id, error: { code: -32000, message: String(e.message || e) } }); }
    return;
  }
  send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${msg.method}` } });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  try { handle(JSON.parse(line)); } catch (e) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
});
