import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function env(name, fallback) {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

export function loadConfig(overrides = {}) {
  const primaryRoot = env('JWIKI_KB', path.join(ROOT, 'eval', 'kb'));
  const primaryId = env('JWIKI_KB_ID', 'default');
  const primaryName = env('JWIKI_KB_NAME', 'Jwiki 知识库');
  let extraKbs = [];
  try { extraKbs = JSON.parse(env('JWIKI_KB_EXTRA', '[]')); } catch { extraKbs = []; }
  let fileKbs = null;
  try {
    const f = env('JWIKI_KBS_FILE', path.join(ROOT, 'config', 'kbs.json'));
    if (f && fs.existsSync(f)) {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(parsed.kbs) && parsed.kbs.length) fileKbs = parsed.kbs;
    }
  } catch { fileKbs = null; }
  const seen = new Set();
  const kbs = fileKbs
    ? fileKbs.filter((k) => k && k.id && k.root).map((k) => ({ id: String(k.id), name: String(k.name || k.id), root: String(k.root), primary: Boolean(k.primary), weakEvidence: Boolean(k.weakEvidence) }))
    : [
      { id: primaryId, name: primaryName, root: primaryRoot, primary: true, weakEvidence: env('JWIKI_KB_WEAK', '0') === '1' },
      ...extraKbs
        .filter((k) => k && k.id && k.root)
        .map((k) => ({ id: String(k.id), name: String(k.name || k.id), root: String(k.root), primary: false, weakEvidence: Boolean(k.weakEvidence) })),
    ].filter((k) => (seen.has(k.id) ? false : (seen.add(k.id), true)));
  const primaryDef = kbs.find((k) => k.primary) || kbs[0];
  const primaryIdResolved = primaryDef ? primaryDef.id : primaryId;
  const primaryRootResolved = primaryDef ? primaryDef.root : primaryRoot;

  return {
    port: Number(env('PORT', 8787)),
    // 用户要求公网可用：默认监听所有网卡；生产应通过防火墙/反代限制入口。
    host: env('HOST', '0.0.0.0'),
    kbRoot: primaryRootResolved,
    kbs,
    primaryKbId: primaryIdResolved,
    jwikiBin: env('JWIKI_BIN', path.join(ROOT, 'vendor', 'jwiki', 'jwiki.mjs')),
    // 生产可切 HTTP；当前默认 CLI，避免假设 Jwiki server 已启动。
    jwikiMode: env('JWIKI_MODE', 'cli'),
    jwikiHttp: env('JWIKI_HTTP', 'http://127.0.0.1:7788'),
    jwikiToken: env('JWIKI_TOKEN', ''),
    // 检索增强默认开启（vendor 内可单项回退）。
    retrievalV2: env('JWIKI_RETRIEVAL_V2', '1') === '1',
    // serving 永远不持有知识库写 token；入库执行器是独立进程/角色。
    writeToken: '',
    ingestEnabled: env('INGEST_ENABLED', '0') === '1',
    externalEnabled: env('EXTERNAL_ENABLED', '0') === '1',
    maxQueryChars: Number(env('MAX_QUERY_CHARS', 800)),
    trustProxy: env('TRUST_PROXY', '0') === '1',
    rateAskPerMin: Number(env('RATE_ASK_PER_MIN', 30)),
    rateExternalPerMin: Number(env('RATE_EXTERNAL_PER_MIN', 10)),
    dataDir: env('DATA_DIR', path.join(ROOT, 'data')),
    model: env('ANSWER_MODEL', 'extractive-v1'),
    generator: env('ANSWER_GENERATOR', 'extractive'),
    dshBin: env('DSH_BIN', 'dsh'),
    dshProfile: env('DSH_PROFILE', 'headless'),
    adminPassword: env('JWIKI_ADMIN_PASSWORD', 'Jwiki@2026'),
    reviewerPassword: env('JWIKI_REVIEWER_PASSWORD', 'Review@2026'),
    userPassword: env('JWIKI_USER_PASSWORD', 'User@2026'),
    feishuAppId: env('FEISHU_APP_ID', ''),
    feishuAppSecret: env('FEISHU_APP_SECRET', ''),
    feishuVerificationToken: env('FEISHU_VERIFICATION_TOKEN', ''),
    ...overrides,
  };
}
