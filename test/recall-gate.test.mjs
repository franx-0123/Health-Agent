import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from '../src/config.mjs';

const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'eval', 'reports', 'improved.json'), 'utf8')).report;
const lockPath = path.join(ROOT, 'eval', 'reports', 'recall.lock.json');
const pct = (s) => Number(String(s).replace('%', ''));

function sha(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }

test('检索代码/评测集变更后必须重跑 eval:gate（lock 校验）', () => {
  assert.ok(fs.existsSync(lockPath), '缺少 recall.lock.json，请先 npm run eval:gate');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  assert.equal(sha(path.join(ROOT, 'vendor', 'jwiki', 'jwiki.mjs')), lock.jwiki_sha256, 'jwiki.mjs 已变，请重跑 npm run eval:gate');
  assert.equal(sha(path.join(ROOT, 'eval', 'cases', '检索评测集.json')), lock.cases_sha256, '评测集已变，请重跑 npm run eval:gate');
});

test('召回回归门：R@1 ≥60、R@5 ≥90、R@10 ≥95（同一评测集/同一口径）', () => {
  assert.ok(pct(report.总体['Recall@1']) >= 60, `R@1 ${report.总体['Recall@1']}`);
  assert.ok(pct(report.总体['Recall@5']) >= 90, `R@5 ${report.总体['Recall@5']}`);
  assert.ok(pct(report.总体['Recall@10']) >= 95, `R@10 ${report.总体['Recall@10']}`);
});

test('负样本拒答不低于基线 83.3%，误拒率不高于 6%', () => {
  const refusalRate = report.拒答['已拒答'] / Math.max(1, report.拒答['负样本']);
  assert.ok(refusalRate >= 0.80, `拒答 ${(refusalRate * 100).toFixed(1)}%`);
  assert.ok(pct(report.拒答['误拒率']) <= 6, `误拒 ${report.拒答['误拒率']}`);
});
