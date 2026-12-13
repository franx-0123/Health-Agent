import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.mjs';

function fakeJwiki() {
  const page = { id: 'p1', title: '测试页', file: 'wiki/p1.md', hk: 2, strongHk: 2, coverage: 0.5, ageDays: 1 };
  return {
    async query() {
      return {
        sufficient: true,
        sufficientWhy: '存在可用依据（强命中或双命中）',
        maxHk: 2, maxStrongHk: 2, maxCoverage: 0.5, topScore: 10, totalHits: 1, filteredByPrivacy: 0,
        pages: [page],
        evidence: [],
      };
    },
    async status() { return { pages: 1 }; },
    readPage() {
      return {
        text: '---\ntitle: 测试页\nsources: ["D001"]\n---\n\n- 故障报告应在恢复后 24 小时内提交。（D001：「故障报告应在恢复后 24 小时内提交。」）',
        body: '- 故障报告应在恢复后 24 小时内提交。（D001：「故障报告应在恢复后 24 小时内提交。」）',
        fm: 'title: 测试页\nsources: ["D001"]',
        sources: ['D001'],
        title: '测试页',
        type: 'concept',
        updated: '2026-12-03',
      };
    },
    readRaw(id) { return id === 'D001' ? '故障报告应在恢复后 24 小时内提交。' : ''; },
  };
}

test('登录后才能 /api/ask；serving 不写库', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jwiki-api-'));
  const app = createApp({ jwiki: fakeJwiki(), dataDir: dir, adminPassword: 'test-pass-123' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const unauthed = await fetch(`${base}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: '故障报告多久提交' }) });
  assert.equal(unauthed.status, 401);

  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'test-pass-123' }) });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('jwiki_session='));

  const r = await fetch(`${base}/api/ask`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ question: '故障报告多久提交' }),
  });
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.decision, 'INTERNAL_ONLY');
  assert.ok(d.sections?.[0]?.items?.[0]?.citations?.length >= 1);
  assert.equal(d.gate?.pass, true);
  await new Promise((r2) => app.server.close(r2));
});
