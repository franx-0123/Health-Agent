import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.mjs';
import { ReviewService } from '../src/external.mjs';

function svc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jwiki-medical-'));
  return new ReviewService({ store: new Store(dir), jwiki: null, ingestFn: null });
}

test('健康库候选必须先医学审核再 approve', async () => {
  const s = svc();
  const c = await s.submit({
    url: 'https://www.who.int/news', title: '健康资料', text: '这是一段健康资料。',
    sourceType: 'official', publishedAt: '2026-12-01', targetKb: 'health',
  });
  assert.equal(c.source_tier, 'A');
  assert.equal(c.medical_review_status, 'required');
  assert.throws(() => s.decide(c.id, { action: 'approve', form: 'merge', targetPage: 'p1' }), /医学审核/);
  s.medicalReview(c.id, { operator: 'medical-1', note: '来源可用' });
  s.decide(c.id, { action: 'approve', form: 'merge', targetPage: 'p1' });
  assert.equal(s.get(c.id).status, 'approved');
});

test('failed 候选只能驳回，不能在页面误点 approve', async () => {
  const s = svc();
  const c = await s.submit({ url: 'https://example.com/x', title: '失败样', text: '一段外部内容。', targetKb: 'health' });
  const v = s.store.candidates();
  v.items.find((x) => x.id === c.id).status = 'failed';
  v.items.find((x) => x.id === c.id).ingest_error = '错误：素材 privacy=personal，不允许并入页面';
  s.store.saveCandidates(v);
  assert.throws(() => s.decide(c.id, { action: 'approve', form: 'merge', targetPage: 'p1' }), /failed candidate/);
  s.decide(c.id, { action: 'reject', reason: '隐私内容，关闭' });
  assert.equal(s.get(c.id).status, 'rejected');
});
