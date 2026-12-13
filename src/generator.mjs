import { spawn } from 'node:child_process';

/**
 * DSH headless 生成适配器（保留接口；默认不启用）。
 * 生产启用前必须验证：dsh --profile headless 的参数、权限模式、超时与 JSON 输出。
 * 它只接收证据包，不接收 Jwiki 写工具，也不自己检索。
 */
export class DshHeadlessGenerator {
  constructor({ bin = process.env.DSH_BIN || 'dsh', profile = 'headless', timeoutMs = 15000 } = {}) {
    this.bin = bin;
    this.profile = profile;
    this.timeoutMs = timeoutMs;
  }

  _prompt({ question, evidence }) {
    return [
      '你是知识库问答生成器。只能使用下面 evidence 中的原文，不得补充外部知识。',
      '输出严格 JSON：{"summary":"...","items":[{"text":"...","raw_id":"Dnnn","quote":"必须逐字出现在 evidence.raw 中"}]}',
      `问题：${question}`,
      `证据：${JSON.stringify(evidence)}`,
    ].join('\n');
  }

  generate({ question, evidence }) {
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, ['--profile', this.profile, '--permission-mode', 'read-only', '--approval-policy', 'never', '-'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      let err = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { child.kill(); } catch {}
        reject(new Error(`DSH headless timeout ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      child.stdout.on('data', (c) => { out += c; });
      child.stderr.on('data', (c) => { err += c; });
      child.on('error', (e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code !== 0) return reject(new Error(`DSH exit ${code}: ${err.slice(0, 500)}`));
        const m = out.match(/```json\s*([\s\S]*?)```/) || out.match(/(\{[\s\S]*\})/);
        if (!m) return reject(new Error('DSH output has no JSON'));
        try {
          const parsed = JSON.parse(m[1]);
          resolve({ ...parsed, raw: out });
        } catch (e) {
          reject(new Error(`DSH JSON parse: ${e.message}`));
        }
      });
      child.stdin.end(this._prompt({ question, evidence }), 'utf8');
    });
  }
}
