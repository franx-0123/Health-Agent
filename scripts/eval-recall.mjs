import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from '../src/config.mjs';

const variant = process.argv.includes('--variant') ? process.argv[process.argv.indexOf('--variant') + 1] : 'improved';
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : path.join(ROOT, 'eval', 'reports', `${variant}.json`);
const kb = path.join(ROOT, 'eval', 'kb');
const cases = path.join(ROOT, 'eval', 'cases', '检索评测集.json');
const fellBackCases = path.join(process.env.USERPROFILE || '', 'Documents', '系统管理部知识库', 'review', '检索评测集.json');
const caseFile = fs.existsSync(cases) ? cases : fellBackCases;

if (!fs.existsSync(caseFile)) {
  console.error('评测集不存在：', caseFile);
  process.exit(2);
}
const env = { ...process.env };
if (variant === 'improved') env.JWIKI_RETRIEVAL_V2 = '1';
else delete env.JWIKI_RETRIEVAL_V2;

const r = spawnSync(process.execPath, [
  path.join(ROOT, 'vendor', 'jwiki', 'eval-retrieval.mjs'),
  kb, '--cases', caseFile, '--k', '10', '--jobs', '8', '--out', out,
], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (r.status !== 0) {
  console.error(r.stdout || r.stderr);
  process.exit(r.status || 1);
}
const rep = JSON.parse(fs.readFileSync(out, 'utf8')).report;
console.log(JSON.stringify({ variant, out, 总体: rep.总体, 分层: rep.分层, 拒答: rep.拒答 }, null, 2));
