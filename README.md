# Health Agent（Jwiki 引擎）· 多入口问答 MVP

> v1.3：按「小豆」参考重做的移动端浅色对话 UI（居中头像、猜你想要卡片、底部悬浮导航）；登录/会话/角色校验；外部 URL 抓取、审核详情抽屉、DSH 深度生成、制度页优先答案、远端 8787 部署。

以 `docs/Jwiki-多入口接入与外部内容治理设计方案.md`（v1.1）为唯一基准实现的第一版可运行骨架。

## 本轮任务清单（对应设计文档章节）

按 §8.1 分期与 §8.4 依赖，本轮落地 **§8.2 第一版 MVP**：Web/H5 问答门户与 App（PWA/壳）入口（§2.3–§2.8、§8.2 T6a/T6b）、网关与编排器（§3.1–§3.4、T3）、Jwiki 只读检索与 DSH 生成适配（§3.3、T5）、内部分流 `H0–H3`/`E1–E5`/`D1a–D8` 与答案门 `V1–V6`（§4、§3.6、T4）、外部候选 `external_candidates` 审核状态机与 `G1–G4`（§5、T7/T8）、管理端待审/日志/指标最小集（§7、T9）、问题日志与基础指标（§6.4–§6.5、T10），以及 §3.3.7 的检索召回修复与回归门。MCP Gateway、飞书/公众号、内容隔离、向量召回按 §8.3 留到后续阶段，本轮不实现。

## 快速开始

```powershell
cd D:\script\ai\answer-agent
node scripts/prepare-eval-kb.mjs     # 复制只读评测快照到 eval/kb（不碰原知识库）
npm test                             # 策略/答案门/审核状态机/API/召回门
npm start                            # http://127.0.0.1:8787
```

浏览器打开 `http://10.14.35.75:8787`（远端，服务监听 `0.0.0.0:8787`）；先登录，后台 `/#review`；PWA 可安装。

**账号**：不再在仓库/文档中提供默认密码。首次生成 `data/users.json` 前，用环境变量
`JWIKI_ADMIN_PASSWORD` / `JWIKI_REVIEWER_PASSWORD` / `JWIKI_USER_PASSWORD` 设置强密码；已有部署在管理员后台「我的」改密或重置。
初始/重置密码的账号，服务端会强制先改密（除 `/api/auth/me`、`/api/auth/password`、`/api/auth/logout` 外 API 返回 403）。
登录接口：`POST /api/auth/login`；会话 Cookie `jwiki_session`（HttpOnly、SameSite=Lax、8 小时；HTTPS 下加 Secure）；`/api/ask`、`/api/admin/*` 未登录返回 401/403。

登录后管理员在「我的」可新增成员、重置密码、停用/启用；停用会立即清掉该用户会话。服务端禁止停用/降级自己、禁止移除最后一个管理员。接口：`GET/POST /api/admin/users`、`PATCH /api/admin/users/:id`。

界面包含：问答对话与引用卡、外部候选提交/URL 抓取、待审表格与详情抽屉（AI 分数/流转记录/通过/驳回）、运营看板（命中率、拒答、P95、队列、高频问题）、系统状态（KB 规模/边界/DSH）。

审核通过后的入库由独立进程执行（serving 不写）：

```powershell
node scripts/worker-ingest.mjs                  # dry-run：列出 approved，不写
$env:JWIKI_KB='C:\Users\Administrator\Documents\系统管理部知识库'
$env:JWIKI_WRITE_TOKEN='<worker 专用写 token>'
node scripts/worker-ingest.mjs --allow-write   # 单实例锁；add→classify→apply→verify
```

> 默认 `JWIKI_KB` 是 `eval/kb` 快照；不显式改到生产库，就不会写生产知识库。

## 知识库与多库检索

当前是 **多知识库**，不是单一系统部库：

| 库 id | 名称 | 本地路径 | 远端路径 |
| --- | --- | --- | --- |
| `health`（默认） | 健康知识库（五行大义-wiki） | `C:\Users\Administrator\Documents\Jwiki-WorkBuddy包\五行大义-wiki` | `/opt/health-kb` |
| `system` | 系统管理部知识库 | `C:\Users\Administrator\Documents\系统管理部知识库`（仓库内快照 `eval/kb`） | `/opt/jwiki-kb` |

- 远端配置文件：`/opt/jwiki-answer-agent/config/kbs.json`（目录保留历史名，避免断路径；服务名已统一为 Health Agent）；仓库模板：`config/kbs.example.json`。
- 页面输入框下方有知识库下拉：`健康知识库（默认）/ 系统管理部知识库 / 全部知识库`。
- 选择“全部知识库”会并行检索两个库、合并页面并标 `kb_id/kb_name`；引用卡显示来源库。
- 健康库默认 `weakEvidence=true`：因为内容是历史问答整理，不替代医生；回答会带“弱证据 / 不替代医生”提示。系统部库按原强命中规则。
- 生产库建议放 `10.14.35.75:/opt/health-kb`（已部署），不要直接改本地原始库；入库前自动备份到 `/opt/health-kb.bak.<时间>.tar.gz`。

## 外部自动检索

- `POST /api/external/search`：Bing RSS → Sogou → DuckDuckGo 依次回退；结果只作为候选线索。
- 审核页「提交线索 → 自动检索」：输入关键词，出结果；点结果抓取正文，再提交待审。
- 抓取有 SSRF 防护（禁私网/环回），只允许 http/https，正文截断；外部内容仍必须走 `external_candidates` 人工审核，不直接入库。

## MCP / 飞书 / App 原生壳

- MCP：`npm run mcp`（Base `src/mcp-gateway.mjs`），提供 `kb_list/kb_query/kb_answer/external_search` 四个工具，走同一套答案门。
- 微信小程序：`wechat-miniprogram/`，原生小程序（非 web-view），登录后用 Bearer token 调 `/api/kbs`、`/api/ask`；开发默认 `http://101.42.44.195:8787`，正式发布必须换 HTTPS 域名并在小程序后台配置 request 合法域名；见 `wechat-miniprogram/README.md`。
- 飞书：`POST /api/feishu/events` 已支持 URL challenge 和消息事件；配置 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_VERIFICATION_TOKEN` 后可回消息。
- App 原生壳：`app-shell/` 已生成 Capacitor `android/`、`ios/` 和 HarmonyOS ArkTS `harmony/` 工程；本机缺 Android SDK、Xcode/CocoaPods、DevEco Studio，三端均未在本机编译出安装包；具体环境、命令和签名见 `app-shell/README.md`。

## 生产入库

- 独立 worker：`systemctl start health-agent-worker.service`（oneshot，单写者）。
- worker 只处理 `approved` 候选，`merge` 写入目标页；`new` 仍需人工先建页。
- 审核详情里 approved 有「启动入库」按钮；serving 只触发 worker，不持写 token/不直接写 KB。
- 远端已安装 unit，当前无 approved 候选，首次运行结果为 `{"ok":0,"failed":0}`。

## 已实现边界

- **serving 不挂写工具、不持写 token**：`src/jwiki-client.mjs` 只有 `query/read/status/verify`；写只属于独立的 `worker-ingest`（`src/worker-ingest.mjs` + `scripts/worker-ingest.mjs`），本仓库默认 `INGEST_ENABLED=0`，`ingest` 返回 503。
- **审核通过后的入库**：`approve` 只把候选置为 `approved`；由独立进程 `node scripts/worker-ingest.mjs --allow-write` 读取 approved 队列，单实例锁 + `JWIKI_WRITE_TOKEN` 校验后调用 `add→classify→apply→verify`；serving 进程不执行该函数。
- **外部内容一律先入 `external_candidates`**：`POST /api/external` 只能创建 `pending_human`；`approve` 后才允许 `ingest`；`reference` 只登记不写库；`reject` 必须填理由。
- **答案门 `V1–V6`**：服务端校验引用归属、逐字引文、内部结论引用、外部 URL/日期、问题—证据槽位；未通过降级为 `WEAK_EVIDENCE` 拒答。
- **`G1–G4`**：`src/policy.mjs` 的 `evaluateExternal` 统一判定来源、时效、相关性、冲突。
- **编号沿用**：`H0–H3`、`E1–E5`、`D1a–D8`、`G1–G4`、`V1–V6`，没有新造并行编号。
- **不修改知识库**：代码只读 `eval/kb`（由 `prepare-eval-kb.mjs` 从原库复制）；`corpus` 未增删。

## 检索召回修复

修复位于 `vendor/jwiki/jwiki.mjs`，通过环境变量可回退：

| 开关 | 默认 | 含义 |
| --- | --- | --- |
| `JWIKI_RETRIEVAL_V2` | 开 | 关闭后完全回到原排序/打分 |
| `JWIKI_V2_SORT` | 开 | 用 `rankScore` 统一排序；关闭恢复 `hk` 优先 |
| `JWIKI_V2_TITLE` | 开 | 标题精确/覆盖加权 |
| `JWIKI_V2_TYPE` | 开 | `concept`/`procedure` 类型加权 |
| `JWIKI_V2_FIELD` | 关 | keywords/aliases 加权（实验显示降 R@5/R@10，默认不开） |
| `JWIKI_V2_DOMAIN` | 关 | 域关键词加权（实验显示降 R@10，默认不开） |

评测口径：85 条用例（65 单页正样本 + 8 多跳 + 12 负样本），Top-K=10，同一快照、同一评测集；未改评测集、未放宽口径。

| 指标 | 基线 | 修复后 |
| --- | --- | --- |
| Recall@1 | 46.2% | **63.1%** |
| Recall@5 | 64.6% | **93.8%** |
| Recall@10 | 73.8% | **98.5%** |
| MRR | 0.549 | **0.757** |
| 负样本拒答率 | 83.3% | 83.3% |
| 误拒率 | 5.5% | 5.5% |

```powershell
npm run eval:gate     # 跑评测并检查门线；失败退出码 1
npm run eval:recall -- --variant baseline
npm run eval:recall -- --variant improved
```

门线：R@1 ≥60%、R@5 ≥90%、R@10 ≥95%、负样本拒答 ≥80%、误拒 ≤6%。`npm test` 会读取 `eval/reports/improved.json` 再校验一次，并用 `eval/reports/recall.lock.json` 锁定 `jwiki.mjs` 与评测集哈希；任何影响检索的改动必须先跑 `npm run eval:gate`，否则 `npm test` 的 lock 校验会失败。

## 目录

```text
src/
  config.mjs         环境配置；serving 的 writeToken 恒为空
  jwiki-client.mjs   Jwiki 只读客户端（CLI/HTTP、页面/原文读取）
  policy.mjs         H/E/D/G/V 规则与答案门
  answer.mjs         抽取式答案、引用抽取、契约
  external.mjs       external_candidates 状态机、AI 初判、入库守卫
  generator.mjs      DSH headless 生成适配器（保留接口，默认未启用）
  store.mjs          JSON 持久化（MVP）
  server.mjs         HTTP API + 静态 Web/App
public/              Web/H5 + PWA（manifest/service worker）
vendor/jwiki/        带 V2 召回开关的 Jwiki 工具副本
test/                policy/review/api/recall-gate
scripts/             prepare-eval-kb / eval-recall / eval-gate
eval/cases/          评测集副本（未改动）
eval/reports/        baseline/improved/ablation 报告
```

## 文档未覆盖、本轮自行决定的实现细节

1. **持久化用 JSON 文件**（`data/`）而不是 PostgreSQL：MVP 单实例、便于测试；生产替换 `src/store.mjs` 接口。
2. **鉴权用请求头 `x-user-id`/`x-role`**：演示用；生产接 SSO，并禁止客户端自报角色。
3. **生成用抽取式 `extractive-v1`**：只搬逐字引文，保证 `V1/V2` 可通过；DSH headless 适配留了同一 `AnswerContract` 接口，接入时替换 `answerQuestion` 的生成段。
4. **外部检索默认关闭**（`EXTERNAL_ENABLED=0`）：本轮只实现人工提交 + 审核状态机；自动抓取适配器未接，`E3` 在无外部通道时回退 `D7`，避免假装有外部能力。
5. **召回字段/域加权默认关闭**：实验显示会降低 R@5/R@10；保留开关用于后续实验。
6. **评测快照**来自原库只读复制；不改原 `review/`。

## 文档

- 设计文档：`docs/Jwiki-多入口接入与外部内容治理设计方案.md`
- 骨架级改动：`docs/JWiki-骨架级改动.md`
- 交接：`work/handoff/第一版开发.md`

## 远端部署（10.14.35.75）

- SSH：`ssh -p 63008 root@10.14.35.75`
- 目录：`/opt/jwiki-answer-agent`（历史目录名，未改名），知识库 `/opt/health-kb`、`/opt/jwiki-kb`
- 服务：`systemctl status health-agent`（端口 8787；旧 `jwiki-answer-agent` 仅作回滚）
- 访问：`http://10.14.35.75:8787`，审核后台 `http://10.14.35.75:8787/#admin`
- DSH：`@deepseek-ai/dsh@0.2.2-rc.5`，profile `headless`，模型 provider `ark`（`glm-5.3-flash`，key 由 `ARK_API_KEY` 提供）
- 远端实测记录：`work/dsh-remote-test.md`

## 已知未实现/未验证

- MCP Gateway 统一入口（§3.11，按 §8.3 第二期）。
- 飞书/公众号适配器、App 原生壳与商店上架（§8.3）。
- DSH headless 已在远端 `10.14.35.75:63008` 实测（单轮生成、工具读取、项目内 `DshHeadlessGenerator` 成功）；尚未接入 `answerQuestion` 默认链路。
- 外部自动抓取、AI 五维初判的真实模型（当前是确定性规则初判）。
- SSO、PostgreSQL、多实例/HA。
