import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ROOT } from '../src/config.mjs';

const kb = path.join(ROOT, 'eval', 'kb');
const caseFile = path.join(ROOT, 'eval', 'cases', '检索评测集.json');
const fallback = path.join(process.env.USERPROFILE || '', 'Documents', '系统管理部知识库', 'review', '检索评测集.json');
const cases = fs.existsSync(caseFile) ? caseFile : fallback;
const out = path.join(ROOT, 'eval', 'reports', 'gate.json');
const env = { ...process.env, JWIKI_RETRIEVAL_V2: '1' };

const r = spawnSync(process.execPath, [
  path.join(ROOT, 'vendor', 'jwiki', 'eval-retrieval.mjs'),
  kb, '--cases', cases, '--k', '10', '--jobs', '8', '--out', out,
], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (r.status !== 0) { console.error(r.stdout || r.stderr); process.exit(r.status || 1); }

const rep = JSON.parse(fs.readFileSync(out, 'utf8')).report;
const pct = (s) => Number(String(s).replace('%', '')) / 100;
const refusalRate = rep.拒答['已拒答'] / Math.max(1, rep.拒答['负样本']);
const misRefusalRate = pct(rep.拒答['误拒率']);
const checks = [
  ['Recall@1', pct(rep.总体['Recall@1']), 0.60, 1],
  ['Recall@5', pct(rep.总体['Recall@5']), 0.90, 1],
  ['Recall@10', pct(rep.总体['Recall@10']), 0.95, 1],
  ['负样本拒答率', refusalRate, 0.80, 1],
];
let ok = true;
for (const [name, value, min] of checks) {
  const pass = value >= min;
  ok = ok && pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${(value * 100).toFixed(1)}% (>= ${(min * 100).toFixed(0)}%)`);
}
const misPass = misRefusalRate <= 0.06;
ok = ok && misPass;
console.log(`${misPass ? 'PASS' : 'FAIL'} 误拒率: ${(misRefusalRate * 100).toFixed(1)}% (<= 6%)`);
if (!ok) {
  console.error('召回门未通过；检索改动不允许合入。');
  process.exit(1);
}
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const lock = {
  generatedAt: new Date().toISOString(),
  jwiki_sha256: sha(path.join(ROOT, 'vendor', 'jwiki', 'jwiki.mjs')),
  cases_sha256: sha(cases),
  metrics: {
    recall1: pct(rep.总体['Recall@1']),
    recall5: pct(rep.总体['Recall@5']),
    recall10: pct(rep.总体['Recall@10']),
    refusal_rate: refusalRate,
    mis_refusal_rate: misRefusalRate,
  },
};
fs.writeFileSync(path.join(ROOT, 'eval', 'reports', 'recall.lock.json'), JSON.stringify(lock, null, 2) + '\n', 'utf8');
console.log('召回门通过：', out);
