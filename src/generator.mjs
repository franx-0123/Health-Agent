import { spawn } from 'node:child_process';
import { stylePrompt } from './answer-styles.mjs';

/**
 * DSH headless 生成适配器（保留接口；默认不启用）。
 * 生产启用前必须验证：dsh --profile headless 的参数、权限模式、超时与 JSON 输出。
 * 它只接收证据包，不接收 Jwiki 写工具，也不自己检索。
 */
export class DshHeadlessGenerator {
  constructor({ bin = process.env.DSH_BIN || 'dsh', profile = 'headless', timeoutMs = 120000 } = {}) {
    this.bin = bin;
    this.profile = profile;
    this.timeoutMs = timeoutMs;
  }

  _prompt({ question, evidence, style = 'standard' }) {
    return [
      '你是 Health Agent 的中文健康问答助手，回答要自然、专业、易懂，不要生硬地复述引文。',
      `回答风格：${stylePrompt(style)}`,
      '风格只影响语气和表达，不得改变事实、引用、医疗安全边界或免责声明；不得色情、性化、歧视、诱导依赖或伪造真人身份。',
      '你可以使用以下知识库 MCP 工具核实事实（不要编造工具不存在）：',
      '- mcp__health-kb__kb_list：列出知识库',
      '- mcp__health-kb__kb_query：检索页面，参数 {"query":"...","kb":"primary","k":5}',
      '- mcp__health-kb__kb_answer：按答案门返回带逐字引用的结构化答案',
      '- mcp__health-kb__external_search：外部公开资料检索，参数 {"query":"...","limit":5}',
      '回答要求：',
      '1. 服务端已经提供 evidence；如果 evidence 足够，直接基于 evidence 回答，不要为了引用重复调用工具；只有 evidence 不足时才调用 kb_query / kb_answer / external_search；',
      '2. 只能基于工具返回结果和下面 evidence，不得补充未核实的事实；',
      '3. 用自然语言直接回答问题：先给结论，再分点解释；避免“根据知识库/以下为引文”这种生硬开头；',
      '4. 健康问题保留必要的就医提示；不要给出诊断、处方或剂量；',
      '5. 回答控制在 500-900 字，重点清楚、不要写成长篇论文；',
      '6. 排版必须适合手机阅读：开头 1-2 句给结论，单独成段；正文用 3-5 个编号要点，每个要点以“1.”“2.”开头并独占一行，每条尽量不超过 80 字；可用 **关键词** 加粗；不要写成一整块大段落；',
      '7. 不要在正文末尾列“来源/参考资料/标题列表”，来源由界面统一展示；',
      '8. 最后输出严格 JSON（放在 ```json 代码块中）：{"summary":"完整自然语言回答","items":[]}。items 可以为空，由服务端附加知识库引用。',
      `问题：${question}`,
      `证据：${JSON.stringify(evidence)}`,
    ].join('\n');
  }

  generate({ question, evidence, style = 'standard' }) {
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
      child.stdin.end(this._prompt({ question, evidence, style }), 'utf8');
    });
  }
}
