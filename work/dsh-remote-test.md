# DSH 远端部署与实测记录（10.14.35.75:63008）

- 时间：2026-12-03 18:47–18:57（Asia/Shanghai）
- 目标：`10.14.35.75`，SSH 端口 `63008`，账号 `root`
- 结果：**成功**。DSH CLI 已安装并完成真实模型调用、真实工具读取、项目内生成适配器调用；项目已用 systemd 部署。

## 1. 连接与环境

```powershell
ssh -p 63008 root@10.14.35.75
```

```text
hostname: TM5138
OS: Ubuntu 22.04 LTS
kernel: 5.15.0-130-generic x86_64
node: v26.7.0 (/usr/local/bin/node)
disk: 50G, used 14G, avail 34G
mem: 3.3Gi total, 630Mi used
dsh: 安装前不存在
```

## 2. 安装 DSH

```bash
npm install -g @deepseek-ai/dsh@0.2.2-rc.5
dsh --version
# 0.2.2-rc.5
```

首次 `dsh headless --help` 自动生成 `~/.dsh/profiles/headless/`。

## 3. 配置模型 Provider

远端已有 `/opt/policy-kb/kb_config.json` 指向 Volcengine Ark 的 OpenAI 兼容端点。未把密钥写入配置，只引用环境变量 `ARK_API_KEY`。

安装 provider 插件：

```bash
npm install -g pnpm@11
printf 'strict-dep-builds=false\n' > ~/.dsh/profiles/headless/.npmrc
dsh plugin --profile headless add @deepseek-ai/dsh-llm-pi-ai@0.2.2-rc.5
```

`~/.dsh/profiles/headless/cordis.patch.yml`：

```yaml
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      ark:
        displayName: Volcengine Ark
        apiKeyEnv: ARK_API_KEY
        api: openai-completions
        baseURL: https://ark.cn-beijing.volces.com/api/coding/v3
        models:
          - id: glm-5.3-flash
            name: GLM-5.3-Flash
            contextWindow: 1000000
            maxTokens: 131072
            input: [text]
- id: agent-default-model
  config:
    provider: ark
    model: glm-5.3-flash
```

配置校验：

```bash
dsh --profile headless --dump-config
```

## 4. 真实 DSH 实测

### 4.1 单轮生成

```bash
export ARK_API_KEY=$(python3 -c "import json;print(json.load(open('/opt/policy-kb/kb_config.json'))['api_key'])")
printf '只回答一个词：DSH_OK\n' | timeout 120 dsh --profile headless --permission-mode read-only --approval-policy never -
```

实际输出：

```text
dsh: reasoning:
The user says "只回答一个词：DSH_OK" ...
DSH_OK
EXIT=0
```

### 4.2 真实工具读取

```bash
printf 'DSH_TOOL_OK_20261203\n' > /root/dsh_tool_test.txt
printf '读取 /root/dsh_tool_test.txt，只回答文件内容，不要解释。\n' | \
  timeout 120 dsh --profile headless --permission-mode read-only --approval-policy never -
```

实际输出：

```text
DSH_TOOL_OK_20261203
EXIT=0
```

### 4.3 项目内生成适配器

`src/generator.mjs` 的 `DshHeadlessGenerator` 在远端直接调用 DSH：

```bash
cd /opt/jwiki-answer-agent
export ARK_API_KEY=$(python3 -c "import json;print(json.load(open('/opt/policy-kb/kb_config.json'))['api_key'])")
node --input-type=module - <<'JS'
import { DshHeadlessGenerator } from './src/generator.mjs';
const g = new DshHeadlessGenerator({ timeoutMs: 120000 });
const r = await g.generate({
  question: '故障报告多久提交？',
  evidence: { raw: { D011: '工作日故障当日/次日跟进并完成在线故障报告初版，周五下班前完成最终版。' } },
});
console.log(JSON.stringify({ ok: true, summary: r.summary, items: r.items }));
JS
```

实际输出：

```json
{"ok":true,"summary":"故障报告需在工作日故障当日/次日跟进并完成在线初版，最终版于周五下班前完成。","items":[{"text":"工作日故障当日/次日跟进并完成在线故障报告初版，周五下班前完成最终版。","raw_id":"D011","quote":"工作日故障当日/次日跟进并完成在线故障报告初版，周五下班前完成最终版。"}]}
```

## 5. 项目部署

```bash
rm -rf /opt/jwiki-answer-agent /opt/jwiki-kb
mkdir -p /opt/jwiki-answer-agent /opt/jwiki-kb
tar -xzf /root/app.tar.gz -C /opt/jwiki-answer-agent
tar -xzf /root/kb.tar.gz -C /opt/jwiki-kb --strip-components=2
```

`/etc/systemd/system/health-agent.service`（目录仍为 `/opt/jwiki-answer-agent`）：

```ini
[Unit]
Description=Jwiki answer agent (read-only serving + review queue)
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/jwiki-answer-agent
Environment=HOST=0.0.0.0
Environment=PORT=8787
Environment=JWIKI_KB=/opt/jwiki-kb
Environment=INGEST_ENABLED=0
ExecStart=/usr/local/bin/node /opt/jwiki-answer-agent/src/server.mjs
Restart=always
RestartSec=3
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now health-agent
```

实际验收：

```text
GET  http://127.0.0.1:8787/api/health  -> ok=true, raw=675, wikiPages=675
POST http://127.0.0.1:8787/api/ask     -> decision=INTERNAL_ONLY, gate.pass=true, citations=2
GET  http://10.14.35.75:8787/          -> HTTP 200
```

### 5.1 应用内 DSH 深度生成

远端 systemd 环境设置 `ANSWER_GENERATOR=dsh`、`DSH_BIN=/usr/local/bin/dsh`，`ARK_API_KEY` 由 `/etc/health-agent.env`（600）提供：

```bash
curl -sS -X POST http://127.0.0.1:8787/api/ask \
  -H 'content-type: application/json' \
  -d '{"question":"故障报告什么时候要交","deep":true}'
```

实际返回（压缩证据包后）：

```json
{"decision":"INTERNAL_ONLY","meta":{"generator":"dsh"},"gate":{"pass":true},"summary":"按《故障管理制度》，工作日故障需当日/次日完成在线故障报告初版，非特殊情况周五下班前完成最终版……"}
```

实测耗时：约 45.6s（60s 超时内）；证据包限制为每 raw 1600 字，避免大页面把 DSH 拖死。抽取式（`deep:false`）同样 `gate.pass=true`，页数为 1（系统部故障管理制度），摘要为制度时限原文。

## 6. 远端自动化

```bash
cd /opt/jwiki-answer-agent
ln -sfn /opt/jwiki-kb eval/kb
npm test          # 12/12 pass
npm run eval:gate # 5/5 pass, R@1 63.1%, R@5 93.8%, R@10 98.5%
```

## 7. 未做/注意

- `INGEST_ENABLED=0`，远端 serving 不写知识库。
- 外部审核队列可用，但入库 worker 未在远端生产库执行。
- DSH 的模型 key 来自现有 `/opt/policy-kb` 配置，仅用于本次实测；生产应由独立凭据管理。
- 远端服务清单与关停建议见本轮报告；未擅自停止业务服务。
