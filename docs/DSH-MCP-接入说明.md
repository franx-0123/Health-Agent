# 服务端 DSH + 知识库 MCP 接入说明

## 目标

问答界面的回答由服务端 DeepSeek Harness（DSH headless）生成；DSH 通过 MCP 工具直接访问 Health Agent 知识库。

## 服务端配置

DSH headless profile：`/root/.dsh/profiles/headless/cordis.patch.yml`

模型 provider：火山引擎 Ark CodingPlan，`deepseek-v4-1-flash-261214`（DeepSeek V4.1 Flash）。

```yaml
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      ark:
        displayName: Volcengine Ark (CodingPlan)
        apiKeyEnv: ARK_API_KEY
        api: openai-completions
        baseURL: https://ark.cn-beijing.volces.com/api/coding/v3
        models:
          - id: deepseek-v4-1-flash-261214
            name: DeepSeek V4.1 Flash
            contextWindow: 1048576
            maxTokens: 393216
            input: [text]
- id: agent-default-model
  config:
    provider: ark
    model: deepseek-v4-1-flash-261214
    reasoningEffort: high
- insert:
    - id: mcp-health-kb
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: health-kb
        transport: stdio
        command: /usr/local/bin/node
        args:
          - /opt/jwiki-answer-agent/src/mcp-gateway.mjs
        cwd: /opt/jwiki-answer-agent
        env:
          JWIKI_KB: /opt/health-kb
          JWIKI_KBS_FILE: /opt/jwiki-answer-agent/config/kbs.json
          EXTERNAL_ENABLED: "1"
          NODE_ENV: production
        failOnStartupError: true
        toolCallTimeoutMs: 60000
```

`ARK_API_KEY` 只放在远端 `/etc/health-agent.env`（chmod 600），不写入仓库。

DSH 启动后会看到：

```text
mcp__health-kb__kb_list
mcp__health-kb__kb_query
mcp__health-kb__kb_answer
mcp__health-kb__external_search
```

已验证：

```text
提示词：请只调用一次 mcp__health-kb__kb_list 工具
返回：[{"id":"health","name":"健康知识库","primary":true},{"id":"system","name":"系统管理部知识库","primary":false}]
```

## 问答链路

```text
Web/小程序 /api/ask
  → 服务端检索 + 决策（保留引用校验）
  → DSH headless（--profile headless）
      → MCP 工具查询知识库 / 外部检索
      → 返回自然语言 JSON summary
  → 服务端把 DSH summary 作为回答主体
  → 附加服务端可校验的引用卡片
  → 返回 UI
```

- `ANSWER_GENERATOR=dsh`；
- UI 的“AI 生成（DSH）”默认勾选并禁用降级；
- `/api/ask` 在配置了 DSH generator 时强制 `deep=true`；
- DSH 返回的 `summary` 优先于抽取式 `summary`；引用仍保留服务端校验；
- 知识库无依据时，DSH 使用外部检索生成回答，并明确标注“未入库”。

## 风格

顶部可选：标准 / 御姐 / 猛男 / 萝莉 / 女朋友。`style` 随 `/api/ask` 传入，DSH prompt 按 persona 生成；风格只改变语气，不改变事实、引用、医疗安全边界。

## 验证记录

```text
POST /api/ask {"question":"高血压对血管有什么影响","style":"yujie"}
→ model=dsh-headless, generator=dsh, style=yujie, gate=True
→ 34.8s；自然语言御姐风回答

POST /api/ask {"question":"2026年流感疫苗什么时候打"}
→ decision=EXTERNAL_ONLY, model=dsh-headless, generator=dsh
→ 外部资料未入库提示
```
