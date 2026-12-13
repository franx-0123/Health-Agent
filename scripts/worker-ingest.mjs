import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.mjs';
import { ReviewService } from '../src/external.mjs';
import { ingestViaJwiki } from '../src/worker-ingest.mjs';
import { loadConfig } from '../src/config.mjs';

const config = loadConfig();
const args = process.argv.slice(2);
const dryRun = !args.includes('--allow-write');
const limitIdx = args.indexOf('--limit');
const limit = limitIdx >= 0 ? (Number(args[limitIdx + 1]) || 50) : 50;
const onlyId = args.includes('--id') ? args[args.indexOf('--id') + 1] : '';
const lockFile = path.join(config.dataDir, 'worker-ingest.lock');
fs.mkdirSync(config.dataDir, { recursive: true });
if (fs.existsSync(lockFile)) {
  console.error('another worker-ingest is running:', lockFile);
  process.exit(3);
}
fs.writeFileSync(lockFile, String(process.pid));

const store = new Store(config.dataDir);
const review = new ReviewService({ store, jwiki: null, ingestFn: null });
const approved = review.list({ status: 'approved' }).filter((c) => !onlyId || c.id === onlyId).slice(0, limit);
if (dryRun) {
  console.log(JSON.stringify({ dryRun: true, approved: approved.map((c) => ({ id: c.id, form: c.suggested_form, target: c.jwiki_page })) }, null, 2));
  fs.rmSync(lockFile, { force: true });
  process.exit(0);
}
if (!process.env.JWIKI_WRITE_TOKEN) {
  console.error('JWIKI_WRITE_TOKEN required for real ingest');
  fs.rmSync(lockFile, { force: true });
  process.exit(4);
}
let ok = 0, failed = 0;
for (const c of approved) {
  try {
    await review.ingest(c.id, { operator: 'worker-ingest', ingestFn: (x) => ingestViaJwiki(x, { kbRoot: config.kbRoot, jwikiBin: config.jwikiBin, allowWrite: true }) });
    ok++;
    console.log('published', c.id);
  } catch (e) {
    failed++;
    console.error('failed', c.id, e.message);
  }
}
fs.rmSync(lockFile, { force: true });
console.log(JSON.stringify({ ok, failed }));
process.exit(failed ? 1 : 0);
