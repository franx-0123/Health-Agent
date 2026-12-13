# JWiki 骨架级改动

> 适用版本：`Jwiki-多入口接入与外部内容治理设计方案.md` v1.1 的第一版实现（2026-12-03）。
> 本文只收“骨架级”改动：改变默认行为、接口契约、数据流或可验证方法的改动。只调参数/配置的项（如 `JWIKI_V2_FIELD=1`、`JWIKI_V2_COV_MIN`）不单列为骨架项，只作为骨架项内的回退开关说明。
> 编号沿用既有体系：`H0–H3`、`E1–E5`、`D1a–D8`、`G1–G4`、`V1–V6`，不新造并行编号。

## 0. 判定标准

满足任一条件才进入本文：

1. 改变 `/query` 或答案契约的字段、顺序或默认行为；
2. 改变一个请求从入口到知识库/模型/审核队列的数据流；
3. 改变“怎么判断检索是否变好”的评测方法或回归门；
4. 改变写权限归属、单写者边界或外部内容准入路径。

不满足以上四条、只改阈值/权重/开关默认值的，只作为对应骨架项的回退开关记录，不单独成项。

## 1. 检索排序骨架：从 `hk` 字典序到 `rankScore`

| 项 | 内容 |
| --- | --- |
| 原行为 | `cmdQuery` 先按 `(hk>0)`、再按 `hk`、最后按 `baseScore` 排序；标题、类型、关键词等信号只在 `baseScore` 内，无法跨 `hk` 比较。结果：`hk=1` 的故障记录页可压过标题完全匹配的制度页。 |
| 现行为 | 先算 `baseScore`（BM25+标题/别名/新鲜度），再叠加标题精确/覆盖、`concept`/`procedure` 类型信号，得到 `rankScore`；页面排序改为 `rankScore` 优先，`hk` 只做并列项。`/query` 输出新增 `rankScore`、`type` 字段，页面顺序即最终排序。 |
| 动到的接口 | `jwiki.mjs query` 的返回契约（新增字段，向后兼容）；`jwiki-server.mjs /query` 透传；调用方不再自行按 `hk` 重排。 |
| 配置/默认开关 | `JWIKI_RETRIEVAL_V2=1`（总开关，默认开）；`JWIKI_V2_SORT=1`（统一排序，默认开）；`JWIKI_V2_TITLE=1`（标题加权，默认开）；`JWIKI_V2_TYPE=1`（类型加权，默认开）。 |
| 怎么回退 | `JWIKI_RETRIEVAL_V2=0` 完全回到原排序/打分；或单独 `JWIKI_V2_SORT=0` 回到 `hk` 优先，`JWIKI_V2_TITLE=0`/`JWIKI_V2_TYPE=0` 关闭单项。 |
| 原生化还要做什么 | 把 `rankScore` 从 `vendor/jwiki` 迁回 Jwiki 主仓；在 `/query` schema 中声明 `rankScore/type` 与排序语义；加 `--explain` 输出各分项；补“标题/类型信号对 `hk` 的边界”契约测试；确认 `sufficient` 与排序解耦（排序变、拒答口径不变）。 |

**实测依据**：只改排序（其余增强关闭）R@1 46.2%→58.5%、R@5 64.6%→92.3%；加类型/标题后 63.1%/93.8%。这是骨架项，不是参数项。

## 2. 检索评测骨架：从一次性报告到冻结评测+门线+lock

| 项 | 内容 |
| --- | --- |
| 原行为 | 评测是一次性脚本/报告：用 `eval-retrieval.mjs` 跑一次、人工看指标；代码或语料变了，没有机制强制重跑；报告与代码版本不绑定。 |
| 现行为 | 固定 85 条评测集（65 单页正样本 + 8 多跳 + 12 负样本）、Top-K=10、同一快照；`eval:gate` 跑基线/修复并检查门线；`recall.lock.json` 锁定 `jwiki.mjs` 与评测集 SHA-256；`npm test` 校验 lock，检索代码或评测集一变就要求重跑 gate。 |
| 动到的接口 | 新增 `npm run eval:gate`、`npm run eval:recall -- --variant baseline` / `--variant improved`；`eval/reports/{baseline,improved,gate}.json`、`recall.lock.json`；`npm test` 增加 lock/门线测试。 |
| 配置/默认开关 | 门线固定在 `scripts/eval-gate.mjs`：R@1≥60%、R@5≥90%、R@10≥95%、负样本拒答≥80%、误拒≤6%。评测集路径固定为 `eval/cases/检索评测集.json`（原文件副本，不改题/期望）。 |
| 怎么回退 | 删除/绕过 gate 会同时失去 lock 保护；回退到旧行为需移除 `test/recall-gate.test.mjs` 与 `scripts/eval-gate.mjs`，不推荐。若只是临时实验，保留 gate、用 `JWIKI_RETRIEVAL_V2=0` 对比基线，不修改评测集。 |
| 原生化还要做什么 | 把评测集/门线/lock 放进 Jwiki 主仓 CI；让 `jwiki query` 自身输出版本号与 `retrieval_hash`；评测集扩充为真实问题分层（按 `H0–H3`/`E1–E5` 标签）；增加多跳“两页都进 Top-K”的独立门线；把 `--now`/快照时点写入报告，避免跨时点不可比。 |

**实测依据**：基线 R@1 46.2%、R@5 64.6%、R@10 73.8%；修复后 63.1%/93.8%/98.5%；负样本 83.3%、误拒 5.5%。评测集与口径未改。

## 3. 答案契约与引用门骨架

| 项 | 内容 |
| --- | --- |
| 原行为 | Jwiki 只返回 `pages[]/evidence[]`，由调用方自行拼答案；没有统一的 `AnswerContract`，没有服务端逐字引用门；`V1–V6` 只存在于设计文档。 |
| 现行为 | 服务端生成统一 `AnswerContract`（`decision`、`sections`、`citations`、`retrieval`、`external`、`meta`）；内部结论必须带 `Dnnn` + 逐字引文；`V1–V6` 在服务端执行，失败降级为 `WEAK_EVIDENCE` 拒答；外部区必须带 URL/日期；`G1–G4` 先过质量门。 |
| 动到的接口 | `POST /v1/ask`（实现 `/api/ask`）返回 `AnswerContract`；`src/policy.mjs validateAnswer`；`src/answer.mjs answerQuestion`；前端只渲染、不改引用。 |
| 配置/默认开关 | 生成器默认 `extractive-v1`（只搬逐字引文）；`ANSWER_MODEL` 可切 `dsh` 适配器（该适配器已在 10.14.35.75 实测，默认仍用抽取式）；`EXTERNAL_ENABLED` 默认关。 |
| 怎么回退 | 关闭答案门会退回“仅检索结果”，不再保证引用合法/逐字；回退需同时移除 `validateAnswer` 调用与前端引用渲染，不推荐。生成器回退到抽取式只需 `ANSWER_MODEL=extractive-v1`。 |
| 原生化还要做什么 | 把 `AnswerContract` 与 `V1–V6` 做成 Jwiki 可复用的包，而不是 answer-agent 私有；`V3` 从启发式槽位匹配升级为可解释的“问题类型—证据槽位”校验；DSH 生成器在真实环境跑通并保留 `meta.usage`；补“无引用句不得出现”的生成后处理。 |

**实测依据**：API 冒烟 `gate.pass=true`、6 条引用；伪引用单测失败；外部候选先过 `G1–G4`。

## 4. 外部内容审核骨架：`external_candidates` + 单写者入库

| 项 | 内容 |
| --- | --- |
| 原行为 | 仓库没有外部内容准入路径；外部资料如果直接给模型，会绕过审核，也无法审计“谁批准、何时入库”。 |
| 现行为 | 外部内容先 `POST /api/external` 建 `external_candidates`；AI 初判后进入 `pending_human`；审核员在后台队列 `approve/reject/needs_info/reference`；`approve` 只到 `approved`；独立 `worker-ingest` 进程在 `--allow-write` 且 `JWIKI_WRITE_TOKEN` 存在时执行 `add→classify→apply→verify`，成功后 `ingested→published`；serving 不调用写函数。 |
| 动到的接口 | `POST /api/external`、`GET /api/admin/queue`、`POST /api/admin/queue/:id/decision`、`POST /api/admin/queue/:id/ingest`（默认 503）；`scripts/worker-ingest.mjs`；状态机 `collected→ai_reviewed→pending_human→approved→ingesting→ingested→published`，另有 `rejected/needs_info/registered/failed`。 |
| 配置/默认开关 | `INGEST_ENABLED=0`（默认，serving 不写）；worker 需 `--allow-write` + `JWIKI_WRITE_TOKEN`；`reference` 只登记、不入库；`merge` 需目标页，`new` 需人工建页。 |
| 怎么回退 | 关闭外部入口：不暴露 `/api/external`、`EXTERNAL_ENABLED=0`；回退到“无外部内容”只需不启动 worker、保持 `INGEST_ENABLED=0`，已有 `external_candidates` 仍可审计。 |
| 原生化还要做什么 | 把 `external_candidates` 状态机做成 Jwiki 原生“外部来源”表；worker 与 `jwiki-mcp` 写工具统一 token/单实例锁；`new` 表单支持人工建页；补 90 天冷却、去重、冲突检测的自动回归；接真实外部抓取与 `G1–G4` 数据源。 |

**实测依据**：候选 `pending_human→approved`；`ingest` 默认 503；临时库副本上 `worker-ingest` 成功 `published`（`D676`）；原知识库未写。

## 5. 读写隔离骨架：serving 不持写 token

| 项 | 内容 |
| --- | --- |
| 原行为 | 若把所有能力都挂到一个 serving 进程，模型 key、Jwiki 读 token、写 token 可能同进程；提示注入或进程泄露可同时拿到读/写。 |
| 现行为 | `src/jwiki-client.mjs` 只有 `query/read/status/verify`；serving 配置 `writeToken=''`；写只属于独立 `worker-ingest`；MCP 直连仅 ops，用户侧走 MCP Gateway（后续期）。 |
| 动到的接口 | `JwikiClient` 类不再有 `add/apply/review`；`worker-ingest.mjs` 独立 CLI；`/api/admin/queue/:id/ingest` 默认 503。 |
| 配置/默认开关 | `INGEST_ENABLED=0`；`JWIKI_WRITE_TOKEN` 只给 worker 环境；serving 不读取该变量。 |
| 怎么回退 | 不允许把写函数加回 serving；若必须临时联调，用独立进程/临时库，不修改 serving 代码。 |
| 原生化还要做什么 | Jwiki 增加“读 token/写 token”分离与 scope 校验；写接口默认只监听本机或 Unix socket；MCP ops 与 worker 共用单实例锁；补“serving 进程无写系统调用”的静态检查。 |

## 6. 入口与编排骨架：Web/PWA + 网关 + 确定性分流

| 项 | 内容 |
| --- | --- |
| 原行为 | 没有统一入口/网关；检索结果直接给调用方，`H0–H3`/`E1–E5`/`D1a–D8` 只存在于文档。 |
| 现行为 | Web/H5 + PWA 入口；网关做鉴权（MVP 请求头）、限流占位、编排；`decide` 输出 `H/E/D`，答案层按 `D` 走内部/外部/拒答；`BOTH` 必须分区；`V1–V6` 服务端执行。 |
| 动到的接口 | `POST /api/ask`、`POST /api/feedback`、`GET /api/admin/*`；`src/policy.mjs decide`。 |
| 配置/默认开关 | `EXTERNAL_ENABLED=0`（无外部通道时 `E3` 回退 `D7`）；`MAX_QUERY_CHARS=800`；MCP/飞书/公众号按 §8.3 后续。 |
| 怎么回退 | 入口回退：只保留 `/api/ask` 与管理端；分流回退：不调用 `decide` 直接拒答（不推荐）；外部回退：`EXTERNAL_ENABLED=0`。 |
| 原生化还要做什么 | 网关接 SSO/真实限流；`decide` 与 Jwiki `sufficient` 解耦并加契约测试；MCP Gateway 复用同一 `/v1/*`；补 `D1a–D8` 的 5 条/决策回归集。 |

### 6.1 账号与会话骨架

| 项 | 内容 |
| --- | --- |
| 原行为 | API 用 `x-role` 请求头，任何客户端可自报 admin；没有登录页、没有会话、没有退出。 |
| 现行为 | 本地账号库（scrypt 加盐哈希）+ `POST /api/auth/login` + HttpOnly/SameSite=Lax 会话 Cookie（8 小时）；角色 `user/reviewer/admin` 服务端强制；未登录 `/api/ask` 401，后台 403；`POST /api/auth/logout`、`POST /api/auth/password`；管理员可新增成员/重置密码/停用启用，服务端禁止自停用、自降级和移除最后一个管理员。 |
| 动到的接口 | `/login` 页面；`/api/auth/me`、`/api/auth/login`、`/api/auth/logout`、`/api/auth/password`；所有业务接口改为会话身份，不再信任 `x-role`。 |
| 配置/默认开关 | 首次生成账号：`admin` / `reviewer` / `user`，密码由 `JWIKI_ADMIN_PASSWORD` 等环境变量或默认值提供；`data/users.json` 600 权限；`must_change=true`。 |
| 怎么回退 | 回退到演示请求头会失去服务端角色校验，不推荐；如需临时关闭登录，只能在测试进程注入 `options.auth`，不能在生产禁用。 |
| 原生化还要做什么 | 接 SSO/OIDC、会话存 Redis/DB、强制首次改密、登录审计、角色-标签联动、CSRF 与限流；把账号库从 JSON 迁到企业目录。 |

### 6.2 多知识库与健康库

| 项 | 内容 |
| --- | --- |
| 原行为 | 单库：`JWIKI_KB` 一个 root，页面 id 全局唯一；没有健康库概念。 |
| 现行为 | `KbRegistry` 管多个 `JwikiClient`；页面加 `kb_id/kb_name/page_key`；`/api/kbs` 列出；`/api/ask` 的 `kb` 可选单库或 `all`；跨库并行检索、按库 sufficient/weak 过滤、合并去重；答案引用显示来源库。 |
| 动到的接口/文件 | `src/kb-registry.mjs`、`src/config.mjs`（`config/kbs.json`）、`src/answer.mjs`（page_key/回读 raw 的 kb 参数）、`src/jwiki-client.mjs`（兼容健康库 manifest 的 `q/path` 字段）、`public/app.js` 知识库下拉。 |
| 现网配置 | 远端 `/opt/jwiki-answer-agent/config/kbs.json`：`health=/opt/health-kb`（默认，`weakEvidence=true`）、`system=/opt/jwiki-kb`；健康库 756 raw / 96 wiki，已从本地 `Jwiki-WorkBuddy包/五行大义-wiki` 复制并备份。 |
| 怎么回退 | 删/改 `config/kbs.json` 回单库 `JWIKI_KB`；页面下拉会自动只显示一个库；不影响 Jwiki 引擎和原 KB。 |
| 原生化还要做什么 | KB 级 ACL/标签、跨库冲突检测与去重（同一主题健康/系统表述冲突）、按库独立索引更新与健康检查、库级配额与审计。 |

### 6.3 外部自动检索

| 项 | 内容 |
| --- | --- |
| 原行为 | 只能手贴文本或 URL；`/api/external/fetch` 单页抓取。 |
| 现行为 | `searchWeb` 按 Bing RSS → Sogou → DuckDuckGo 回退；`POST /api/external/search` 返回候选；`POST /api/external/auto` 自动抓取并创建 `pending_human` 候选；目标站 403 时用搜索摘要入待审，不直接进内部库；SSRF 防护保留。 |
| 配置/开关 | 无外部搜索 key；`externalEnabled` 仍控制“无内部依据时自动转外部”的决策，不等于关闭搜索入口；候选仍需人工 approve。 |
| 怎么回退 | 关闭前端按钮/接口即可；或 `EXTERNAL_ENABLED=0` 只保留人工提交；已建候选可 reject。 |
| 原生化还要做什么 | 搜索源白名单/配额/内容分级、去广告、robots/版权策略、抓取正文质量评估、自动生成五维 AI 初审、来源可信度库。 |

### 6.4 MCP / 飞书 / App 原生壳

| 项 | 内容 |
| --- | --- |
| 原行为 | 只有 Web/H5；无 MCP 工具、无飞书事件、无 App 壳。 |
| 现行为 | MCP：`src/mcp-gateway.mjs`（stdio JSON-RPC）提供 `kb_list/kb_query/kb_answer/external_search`，复用同一答案门；飞书：`POST /api/feishu/events` 支持 challenge/消息事件，配置 `FEISHU_APP_ID/SECRET/VERIFICATION_TOKEN` 可回消息；App：`app-shell/android/`、`ios/`、`harmony/` 已生成工程骨架，`appId=com.healthagent.app`、`appName=Health Agent`，复用 `public/`；本机缺 Android SDK/Xcode/DevEco，三端未编译。 |
| 动到的接口 | `npm run mcp`；`/api/feishu/events`；`app-shell/`。 |
| 怎么回退 | 不启动 MCP 进程即可；飞书不配置 app 凭证只收事件不回消息；App 壳未生成工程，不影响 Web。 |
| 原生化还要做什么 | MCP 鉴权/租户/限流和远程 transport；飞书签名校验/卡片/权限范围；App Android/iOS 工程、推送、图标、Deep Link、商店签名。 |

### 6.5 生产入库 worker

| 项 | 内容 |
| --- | --- |
| 原行为 | `ingest` 恒 503；serving 不写库，worker 未部署。 |
| 现行为 | 独立 `health-agent-worker.service`（oneshot，单写者）处理 `approved`；serving 只在 `INGEST_ENABLED=1` + 候选已 approved 时触发 systemd，不持写 token；写前有 `/opt/health-kb.bak.<时间>.tar.gz`；UI approved 详情有「启动入库」。 |
| 动到的接口 | `POST /api/admin/queue/:id/ingest`；`scripts/worker-ingest.mjs --allow-write [--id]`；worker unit。 |
| 怎么回退 | `systemctl stop/disable health-agent-worker`；`INGEST_ENABLED=0`；用备份 tar 恢复 `/opt/health-kb`。 |
| 原生化还要做什么 | 队列/重试/死信、按 id 单条 worker、事务与并发锁、`new` 页面人工建页流程、入库前后 diff/审计、KB 一致性校验和灰度。 |

## 7. 不属于骨架级的项（明确排除）

以下是参数/配置级，不进入本文骨架清单：

- `JWIKI_V2_FIELD=1`、`JWIKI_V2_DOMAIN=1`、`JWIKI_V2_COV_MIN=0.15`、`JWIKI_V2_EXPAND=1`：实验开关，默认关闭；实测字段/域/扩展会降 R@5/R@10，覆盖阈值会显著提高误拒率，未采用。
- `ANSWER_MODEL`、`PORT`、`DATA_DIR`、`MAX_QUERY_CHARS` 等运行参数。
- 前端样式、文案、PWA 图标等表现层细节。

## 8. 拿到 JWiki 骨架后继续完善原生能力的顺序

1. **先迁排序**：把 `rankScore`/标题/类型信号迁入 Jwiki 主仓，保留 `JWIKI_RETRIEVAL_V2=0` 兼容；补 `/query` schema 与契约测试。
2. **再迁评测**：把 85 条评测集、`eval:gate`、`recall.lock` 放进 Jwiki CI；让 `jwiki query` 输出 `retrieval_version`/`retrieval_hash`。
3. **再迁答案门**：把 `AnswerContract`/`V1–V6` 抽成 Jwiki 可复用包；`V3` 从槽位启发式升级；DSH 生成适配器已实测，下一步接入 `answerQuestion` 并跑 `V1/V2` 回归。
4. **再迁审核**：把 `external_candidates` 与 `G1–G4` 做成 Jwiki 原生外部来源表；worker 单实例锁与读写 token 分离。
5. **最后扩入口**：MCP Gateway、飞书/公众号按 §8.3；所有入口共用同一 `/v1/*` 与同一审核/日志口径。

## 9. 兼容性与风险

- `/query` 新增字段是**向后兼容**的；但调用方若自己按 `hk` 重排，会抵消 `rankScore`，必须改为使用返回顺序。
- `rankScore` 排序改变页面顺序，依赖旧顺序的测试/看板需同步更新。
- `recall.lock.json` 会阻止“改了检索代码但不跑评测”；这是有意的门，不是 bug。
- 评测集仍是 85 条、单库快照；过拟合风险存在，扩集前不把 63.1%/93.8% 当成泛化结论。
- `worker-ingest` 仅在临时库副本验证过；生产接入前必须做真实库演练与回滚快照。
- DSH headless 已在 `10.14.35.75:63008` 实测：单轮生成、真实工具读取、项目内 `DshHeadlessGenerator` 均成功；当前默认仍抽取式生成，接入答案前需做 `V1/V2` 与超时回归。

## 10. 本轮远端实测状态（供接手）

- 目标机：`10.14.35.75:63008`，Ubuntu 22.04，Node v26.7.0。
- DSH：`@deepseek-ai/dsh@0.2.2-rc.5`，profile `headless`，provider `ark`（`glm-5.3-flash`，`ARK_API_KEY` 运行时注入）。
- 已实测：`DSH_OK` 单轮生成、读取 `/root/dsh_tool_test.txt` 返回 `DSH_TOOL_OK_20261203`、项目内 `DshHeadlessGenerator` 返回合法 JSON + 逐字 quote；应用 `deep:true` 约 45.6s，`deep:false` 走抽取式。
- 项目：工程名 `health-agent`，目录保留历史名 `/opt/jwiki-answer-agent`；KB `/opt/health-kb` 与 `/opt/jwiki-kb`；systemd `health-agent` 监听 8787；远端 `npm test` 14/14、`eval:gate` 5/5。
- 已停：chat-agent-web、policy-kb、sec-agent、redis-server、hermes-gateway；仅保留 8787 与基础系统/腾讯云 agent。
- 未做：生产库入库、外部自动搜索、SSO/HA、MCP/飞书/公众号、App 原生壳；多跳/口语召回分层目标仍未全达。
