# 远端服务清单与关停建议（10.14.35.75）

检查时间：2026-12-03 18:47–18:58（Asia/Shanghai）
系统：Ubuntu 22.04，3.3 GiB 内存（关停前约 630 MiB，关停后约 444 MiB），50 GB 磁盘（已用 14 GB）。

## 正在监听/运行

| 服务/进程 | 端口 | 目录 | 说明 | 判断 |
| --- | --- | --- | --- | --- |
| `health-agent`（原 `jwiki-answer-agent`） | 8787 | `/opt/jwiki-answer-agent`（历史目录名） | 知识库问答 + 外部审核队列，systemd | **保留** |
| `chat-agent-web` | 9588 | `/opt/chat-agent` | 旧「dream agent · 系统设计战略对话」页面，2026-09-02 启动，近期日志只有连接重置 | **可停候选** |
| `policy-kb` | 8777 | `/opt/policy-kb` | 保险条款知识库，190 MB，数据 2026-12-02 有更新 | 先确认；可能是业务 |
| `hermes-agent gateway` | 8642 | `/root/.hermes` | Hermes agent gateway，327 MB，已运行 93 天 | 先确认；可能是业务 |
| `redis-server` | 16379 | `/var/lib/redis` | Redis，3.3 MB | 可能被上述应用使用；暂留 |
| `sec-agent` | — | `/usr/local/sec-agent` | Prism/Odin 安全 agent，MQTT 心跳 | **保留**（安全） |
| `barad_agent` / `YDService` | — | `/usr/local/qcloud` | 腾讯云监控/云镜安全 | **保留**（云平台） |
| `stargate` cron | — | `/usr/local/qcloud/stargate` | 腾讯云 agent 启动器 | **保留** |
| `docker` + `containerd` | 37057（containerd 本地） | — | 无任何容器 | 可选停；不影响现有进程 |
| `sshd` | 63008 | — | SSH | **保留** |
| `systemd-resolved`、`ntpd`、`sssd`、`rsyslog`、`auditd` | 53/123 等 | — | 基础系统服务 | **保留** |
| `ModemManager`、`packagekit`、`multipathd` | — | — | 服务器通常不需要 | 可选停，收益很小 |

## 本次已执行的关停（用户确认）

```bash
systemctl disable --now chat-agent-web policy-kb sec-agent redis-server
systemctl --user disable --now hermes-gateway
```

执行后状态：

| 服务 | 状态 |
| --- | --- |
| chat-agent-web | inactive |
| policy-kb | inactive |
| sec-agent | inactive |
| redis-server | inactive |
| hermes-gateway（user） | stopped（unit 显示 failed，已 reset） |
| health-agent | active（8787） |

端口检查：9588、8777、8642、16379 均已关闭，仅 8787 监听。内存从约 630 MiB 降到约 444 MiB。

## 建议

**不建议直接批量关停**：`policy-kb`、`hermes-agent`、`redis` 可能是现有业务；`sec-agent`、腾讯云 agent 是安全/监控；停错会影响云主机防护或现有应用。以上服务已按用户要求关停；如需恢复：

```bash
systemctl enable --now chat-agent-web policy-kb sec-agent redis-server
systemctl --user enable --now hermes-gateway
```

`sec-agent` 若显示 failed，先 `systemctl reset-failed sec-agent` 再启动。

## 本次未执行关停

腾讯云 `barad_agent` / `YDService` / `stargate`、`sshd`、`systemd-*`、`ntpd`、`sssd`、`auditd` 等保持运行。
