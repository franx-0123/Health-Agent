import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

function cli(bin, args, timeout = 60000) {
  return run(process.execPath, [bin, ...args], { timeout, maxBuffer: 32 * 1024 * 1024 });
}

function removeRaw(kbRoot, rawId) {
  try {
    const manifestPath = path.join(kbRoot, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const item = (manifest.items || []).find((x) => x.id === rawId);
    if (!item) return;
    const file = path.join(kbRoot, item.file || '');
    if (item.file && fs.existsSync(file)) fs.rmSync(file, { force: true });
    manifest.items = manifest.items.filter((x) => x.id !== rawId);
    manifest.updatedAt = new Date().toISOString();
    const tmp = `${manifestPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, manifestPath);
  } catch (e) {
    throw new Error(`raw cleanup failed for ${rawId}: ${e.message}`);
  }
}

/**
 * 入库执行器（单写者）。只在显式 allowWrite 时调用；serving 不调用它。
 * 仅支持 merge（已有目标页）；new 需要先人工建页，避免自动造页。
 */
export async function ingestViaJwiki(candidate, { kbRoot, jwikiBin, allowWrite = false } = {}) {
  if (!allowWrite) throw new Error('write disabled: worker-ingest allowWrite=false');
  if (!candidate || candidate.suggested_form !== 'merge') throw new Error('worker-ingest only supports merge; create page manually first');
  if (!candidate.jwiki_page) throw new Error('merge target page required');
  if (!candidate.text || String(candidate.text).trim().length < 10) throw new Error('candidate text too short');
  const tmp = path.join(os.tmpdir(), `jwiki-ingest-${candidate.id}.md`);
  fs.writeFileSync(tmp, String(candidate.text).trim() + '\n', 'utf8');
  let rawId = '';
  try {
    const add = await cli(jwikiBin, ['add', kbRoot, tmp, '--title', candidate.title || '外部资料', '--url', candidate.source_url || '', '--trust', '0']);
    const m = add.stdout.match(/已采集：\s*([A-Z]\d{3})/);
    if (!m) throw new Error('add output has no raw id');
    rawId = m[1];
    const classify = await cli(jwikiBin, ['classify', kbRoot, rawId, '--page', candidate.jwiki_page]);
    JSON.parse(classify.stdout); // 分类必须返回合法 JSON
    await cli(jwikiBin, ['apply', kbRoot, rawId, '--to', candidate.jwiki_page]);
    await cli(jwikiBin, ['verify', kbRoot]);
    return { rawId, page: candidate.jwiki_page };
  } catch (e) {
    if (rawId) removeRaw(kbRoot, rawId);
    throw e;
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
}
