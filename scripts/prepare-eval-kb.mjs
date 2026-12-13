import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.mjs';

const src = process.env.KB_SOURCE || path.join(process.env.USERPROFILE || '', 'Documents', '系统管理部知识库');
const dst = path.join(ROOT, 'eval', 'kb');
if (!fs.existsSync(src)) {
  console.error('KB source not found:', src);
  process.exit(2);
}
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });
for (const d of ['raw', 'wiki', 'maps', 'entities']) {
  const p = path.join(src, d);
  if (fs.existsSync(p)) fs.cpSync(p, path.join(dst, d), { recursive: true });
}
for (const f of ['manifest.json', 'corpus.json', 'purpose.md', 'index.md', 'log.md', 'AGENTS.md']) {
  const p = path.join(src, f);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dst, f));
}
console.log('evaluation KB snapshot:', dst);
