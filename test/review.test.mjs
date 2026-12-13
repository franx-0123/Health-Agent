import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.mjs';
import { ReviewService } from '../src/external.mjs';

function svc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jwiki-review-'));
  const store = new Store(dir);
  return new ReviewService({ store, jwiki: null });
}

test('外部候选：submit → pending_human；reject 必须理由；approve 后才允许 ingest', async () => {
  const s = svc();
  const c = await s.submit({ url: 'https://example.com/a', title: '外部制度', text: '制度要求：24 小时内提交报告。', sourceType: 'official', publishedAt: '2026-11-01' });
  assert.equal(c.status, 'pending_human');
  assert.ok(c.ai_verdict);
  assert.throws(() => s.decide(c.id, { action: 'reject' }), /reason required/);
  await assert.rejects(() => s.ingest(c.id, { ingestFn: async () => ({ rawId: 'D999', page: 'p' }) }), /approved/);
  s.decide(c.id, { action: 'approve', form: 'merge', targetPage: 'p1' });
  assert.equal(s.get(c.id).status, 'approved');
  const done = await s.ingest(c.id, { ingestFn: async () => ({ rawId: 'D999', page: 'p1' }) });
  assert.equal(done.status, 'published');
});

test('仅登记 reference 直接 registered，不进入写链路', async () => {
  const s = svc();
  const c = await s.submit({ url: 'https://example.com/b', title: '参考', text: '一段外部资料。', sourceType: 'media', publishedAt: '2026-11-01' });
  s.decide(c.id, { action: 'approve', form: 'reference' });
  assert.equal(s.get(c.id).status, 'registered');
});

test('未配置 worker-ingest 时 ingest 被拒绝（serving 不写库）', async () => {
  const s = svc();
  const c = await s.submit({ url: 'https://example.com/c', title: '外部', text: '内容内容内容。', sourceType: 'official', publishedAt: '2026-11-01' });
  s.decide(c.id, { action: 'approve', form: 'merge', targetPage: 'p1' });
  await assert.rejects(() => s.ingest(c.id), /ingest disabled/);
});
