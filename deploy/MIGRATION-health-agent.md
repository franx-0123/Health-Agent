# 工程名迁移：jwiki-answer-agent → Health Agent

## 结论与边界

- 对外产品名：`Health Agent`。
- npm 包名：`health-agent`（npm 不允许大写和空格；`package.json` 另写 `displayName: "Health Agent"`）。
- systemd 服务：`health-agent`、`health-agent-worker`。
- **目录不动**：继续使用 `/opt/jwiki-answer-agent`，避免 `WorkingDirectory`、`ExecStart`、`config/kbs.json`、部署脚本和文档路径同时断裂。
- 旧单元保留但禁用，便于 5 分钟内回滚。

## 迁移步骤（远端）

```bash
set -e
cd /opt/jwiki-answer-agent

# 1) 复制环境文件，不删除旧文件
cp -a /etc/jwiki-answer-agent.env /etc/health-agent.env
cp -a /etc/jwiki-worker.env /etc/health-agent-worker.env

# 2) 安装新 unit（模板在仓库 deploy/）
install -m 644 deploy/health-agent.service /etc/systemd/system/health-agent.service
install -m 644 deploy/health-agent-worker.service /etc/systemd/system/health-agent-worker.service

# 3) 停旧、禁旧、启新
systemctl disable --now jwiki-answer-agent.service
systemctl daemon-reload
systemctl enable --now health-agent.service
systemctl status health-agent.service --no-pager -n 5

# 4) 验证
curl -sS -c /tmp/ha.cookie -X POST http://127.0.0.1:8787/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"Jwiki@2026"}' >/dev/null
curl -sS -b /tmp/ha.cookie http://127.0.0.1:8787/api/health
systemctl is-active health-agent
ss -lntp | grep 8787
```

旧 `jwiki-worker-ingest.service` 保留但禁用；新 worker 只在审核页触发时启动：

```bash
systemctl start health-agent-worker.service
```

## 回滚

```bash
systemctl disable --now health-agent.service
systemctl daemon-reload
systemctl enable --now jwiki-answer-agent.service
# 如果新 worker 已装也未启用，无影响；旧 worker 仍可按需启动
systemctl status jwiki-answer-agent.service --no-pager -n 5
```

回滚不需要动 `/opt/jwiki-answer-agent`、知识库、数据目录或环境变量内容。

## 代码改动

- `package.json`：`name: health-agent`，新增 `displayName: Health Agent`。
- `src/server.mjs`：`/api/health` 与 `/api/status` 的 `service` 字段、启动日志。
- `deploy/health-agent.service`、`deploy/health-agent-worker.service`：新 unit 模板。
- `src/server.mjs`：worker 触发目标改为 `health-agent-worker.service`。
- README / 当前交接 / 骨架文档：服务名改为 `health-agent`；路径保留历史目录名。

## 未改

- 目录 `/opt/jwiki-answer-agent`。
- 知识库路径 `/opt/health-kb`、`/opt/jwiki-kb`。
- 数据目录、环境变量内容、端口 8787、登录账号。
- 历史设计文档中的 Jwiki 引擎名（Jwiki 仍是检索引擎）。
