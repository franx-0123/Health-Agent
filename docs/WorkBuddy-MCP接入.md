# WorkBuddy MCP 接入 Health Agent

WorkBuddy 使用 CodeBuddy 内核，MCP 配置文件在：

```text
%USERPROFILE%\.codebuddy\mcp.json
```

Health Agent 的 MCP 是 **stdio JSON-RPC**；WorkBuddy 本机启动 `scripts/mcp-remote.mjs`，它再通过 HTTP 调远端 `10.14.35.75:8787`。这样不用把知识库复制到 WorkBuddy 机器，也不会把写入口暴露给客户端。

## 一、配置

在 `%USERPROFILE%\.codebuddy\mcp.json` 的 `mcpServers` 里增加（保留原有 `jwiki` 等其他项）：

```json
{
  "mcpServers": {
    "health-agent": {
      "type": "stdio",
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "D:\\script\\ai\\answer-agent\\scripts\\mcp-remote.mjs"
      ],
      "env": {
        "HEALTH_AGENT_BASE": "http://10.14.35.75:8787",
        "HEALTH_AGENT_USER": "user",
        "HEALTH_AGENT_PASSWORD": "User@2026"
      }
    }
  }
}
```

说明：

- `command` 写本机 Node 绝对路径；`node` 不在 WorkBuddy 的 PATH 里时也能启动。
- `HEALTH_AGENT_USER/PASSWORD` 是登录 Health Agent 的账号；建议在页面“我的”新建一个普通用户 `workbuddy`，不要用 admin。上面示例用的是现有测试账号 `user`。
- 密码明文在 `mcp.json`；这是本机文件，不要提交到 GitHub。
- 远端服务当前是 HTTP；手机/其他机器需能访问 `10.14.35.75:8787`（VPN/内网）。

## 二、重启与验证

1. 保存 `mcp.json`。
2. **完全退出 WorkBuddy 再打开**，不是只关窗口。
3. 在 WorkBuddy 里问：

```text
用 health-agent 查一下：高血压对血管有什么影响
```

预期：WorkBuddy 调用 `kb_query` 或 `kb_answer`，返回摘要 + `citations`（page/raw_id/quote）。

手工验证 MCP 进程：

```powershell
$env:HEALTH_AGENT_BASE='http://10.14.35.75:8787'
$env:HEALTH_AGENT_USER='user'
$env:HEALTH_AGENT_PASSWORD='User@2026'
@'
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"kb_list","arguments":{}}}
'@ | node D:\script\ai\answer-agent\scripts\mcp-remote.mjs
```

预期第一行是 `initialize` 结果，第二行有 3 个工具，第三行返回健康库/系统库。

## 三、工具

| 工具 | 作用 | 远端接口 |
| --- | --- | --- |
| `kb_list` | 列出知识库 | `GET /api/kbs`（带登录 Cookie） |
| `kb_query` | 检索并回答，返回 citations | `POST /api/ask` |
| `kb_answer` | 同上，兼容不同客户端命名 | `POST /api/ask` |

没有暴露写工具、审核工具；WorkBuddy 只能问，不能直接改知识库。

## 四、常见问题

| 现象 | 原因/处理 |
| --- | --- |
| WorkBuddy 看不到工具 | 没重启；`mcp.json` JSON 不合法；command 路径错 |
| `login failed: HTTP 401` | 账号密码错；账号被停用 |
| `kbs failed: HTTP 401` | Cookie 没带上或登录失败，看上一行 |
| `ask failed: HTTP 401` | 同上 |
| 连接超时 | 本机访问不到 `10.14.35.75:8787`；先 `curl http://10.14.35.75:8787/api/health` |
| 返回 `REFUSE` | 知识库没有足够依据，或命中健康安全边界；看 `refusal_reason` |

## 五、与已有 `jwiki` MCP 的区别

- `jwiki` MCP：直连本机 `.codebuddy\jwiki\vault`，有 10 个工具，含写/审核工具；适合单机知识库。
- `health-agent` MCP：连远端 Health Agent，只有读/问答工具；复用统一答案门、健康安全边界和多库。
- 两者可以同时存在；工具名前缀不同，不会冲突。
