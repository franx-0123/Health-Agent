import fs from 'node:fs';
import path from 'node:path';

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

export class Store {
  constructor(dataDir) {
    this.dir = dataDir;
    ensureDir(dataDir);
    this.candidatesFile = path.join(dataDir, 'external_candidates.json');
    this.eventsFile = path.join(dataDir, 'review_events.json');
    this.logsFile = path.join(dataDir, 'query_logs.jsonl');
    this.feedbackFile = path.join(dataDir, 'feedback.json');
  }

  candidates() { return readJson(this.candidatesFile, { items: [] }); }
  saveCandidates(v) { writeJson(this.candidatesFile, v); }
  events() { return readJson(this.eventsFile, { items: [] }); }
  appendEvent(e) {
    const v = this.events();
    v.items.push(e);
    writeJson(this.eventsFile, v);
  }
  appendLog(row) {
    ensureDir(this.dir);
    fs.appendFileSync(this.logsFile, JSON.stringify(row) + '\n', 'utf8');
  }
  logs(limit = 200) {
    if (!fs.existsSync(this.logsFile)) return [];
    return fs.readFileSync(this.logsFile, 'utf8').split('\n').filter(Boolean).slice(-limit).map((x) => {
      try { return JSON.parse(x); } catch { return null; }
    }).filter(Boolean);
  }
  feedback() { return readJson(this.feedbackFile, { items: [] }); }
  addFeedback(row) {
    const v = this.feedback();
    v.items.push(row);
    writeJson(this.feedbackFile, v);
  }
}
