import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from '../src/config.mjs';

const files = [
  ...fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.mjs')).map((f) => path.join(ROOT, 'src', f)),
  ...fs.readdirSync(path.join(ROOT, 'scripts')).filter((f) => f.endsWith('.mjs')).map((f) => path.join(ROOT, 'scripts', f)),
  path.join(ROOT, 'vendor', 'jwiki', 'jwiki.mjs'),
];
let failed = false;
for (const f of files) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { failed = true; console.error(`${f}\n${r.stderr}`); }
}
if (failed) process.exit(1);
console.log(`syntax OK: ${files.length} files`);
