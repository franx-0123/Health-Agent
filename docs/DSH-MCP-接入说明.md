# 服务端 DSH + 知识库 MCP 接入说明

## 目标

问答界面的回答由服务端 DeepSeek Harness（DSH headless）生成；DSH 通过 MCP 工具直接访问 Health Agent 知识库。

## 服务端配置

DSH headless profile：`/root/.dsh/profiles/headless/cordis.patch.yml`

已挂载的 MCP：

```yaml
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

## 模型 provider 说明（重要）

服务端的原 Ark key（`ARK_API_KEY`）目前：

- CodingPlan：`InvalidSubscription`（过期/未订阅）；
- 标准 `/api/v3`：账号下所有模型均为 `ModelNotOpen` / `NotFound`。

因此当前 DSH 的模型 provider 临时走：

```text
server DSH -> http://127.0.0.1:3425/v1 -> 本机 Magpie -> 模型
```

`127.0.0.1:3425` 是本机通过 SSH 反向隧道映射到服务端的 Magpie 网关，隧道进程由本机 `work/magpie_tunnel.py` 维护。

这意味着：

- **本机 Magpie 和隧道运行期间**，DSH 回答可用；
- 本机关机/休眠/隧道断开后，DSH 调用会失败，服务端会回退抽取式（或报错）；
- 这不是长期生产方案。长期方案二选一：
  1. 在火山 Ark 控制台续费 CodingPlan，或开通任意一个模型，把 `ARK_API_KEY` 换成有效 key，然后把 provider 切回 Ark；
  2. 在服务器本机部署一个稳定的 OpenAI 兼容模型网关，替换 `baseURL`。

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
- UI 的“AI 生成（DSH）”已默认勾选并禁用降级；
- `/api/ask` 在配置了 DSH generator 时强制 `deep=true`，不再因前端传 `deep:false` 走抽取式；
- DSH 返回的 `summary` 优先于抽取式 `summary`；引用仍保留服务端校验；
- 知识库无依据时，DSH 使用外部检索生成回答，并明确标注“未入库”。

## 验证记录

```text
POST /api/ask {"question":"高血压对血管有什么影响","kb":"health"}
→ model=dsh-headless, generator=dsh, gate=True
→ 自然语言回答约 20.7s

POST /api/ask {"question":"2026年流感疫苗什么时候打","kb":"health"}
→ decision=EXTERNAL_ONLY, model=dsh-headless, generator=dsh
→ 自然语言回答约 59.4s，标注外部资料未入库
```
