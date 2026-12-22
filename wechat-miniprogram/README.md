# Health Agent 微信小程序

原生微信小程序（不是 web-view），直接通过 `wx.request` 调 Health Agent 的 `/api/auth/login`、`/api/kbs`、`/api/ask`。  
只做用户问答，不暴露审核/入库/用户管理。

## 一、目录

```text
wechat-miniprogram/
├── project.config.json      # 开发者工具工程配置（appid=touristappid）
├── app.js / app.json / app.wxss
├── config.js                # BASE_URL，开发默认 http://101.42.44.195:8787
├── sitemap.json
├── utils/api.js             # Bearer token 登录、请求、知识库、问答
└── pages/
    ├── login/               # 登录页
    └── chat/                # 对话页：知识库选择、猜你想要、引用卡片、免责声明
```

## 二、开发调试（本机 + 公网 IP）

1. 打开微信开发者工具 → 导入项目 → 目录选 `D:\script\ai\answer-agent\wechat-miniprogram`；
2. AppID：先用 `touristappid`（测试号），或改成你自己的小程序 AppID；
3. 详情 → 本地设置 → 勾选 **“不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书”**；
4. 编译，使用账号登录。可用 `work/security-credentials.json` 里的 `user` 账号（普通用户，已设为 `must_change=false`）；不要用 admin/reviewer。

服务端必须已是最新代码：登录接口返回 `token`，并支持 `Authorization: Bearer <token>`。

## 三、正式发布前必须做

微信小程序正式版**不允许** `http://` 和 IP 作为 `wx.request` 域名。当前 `http://101.42.44.195:8787` 只能用于开发者工具调试。

必须：

1. 准备已备案的 HTTPS 域名，例如 `https://health.example.com`；
2. 用 Caddy/Nginx/Cloudflare Tunnel 把 HTTPS 反代到 `101.42.44.195:8787`；
3. 微信公众平台 → 开发管理 → 开发设置 → 服务器域名 → `request 合法域名` 添加 `https://health.example.com`；
4. 把 `config.js` 的 `BASE_URL` 改成 `https://health.example.com`；
5. 在开发者工具关闭“不校验合法域名”，重新编译；
6. 用你自己的 AppID 上传代码、提交审核、发布。

> 不要用 `https://101.42.44.195`：IP 证书通常不被微信接受，且无备案域名无法配置 request 合法域名。

## 四、登录方式

- 小程序登录调 `POST /api/auth/login`，服务端返回 `{ ok, user, token }`；
- token 存 `wx.setStorageSync('health_agent_token')`；
- 后续请求带 `Authorization: Bearer <token>`；
- token 有效期 8 小时；401 时自动回登录页；
- 不使用小程序 `wx.login`/手机号（当前服务端没有微信 openid 绑定；以后可扩展）。

## 五、限制

- 只读问答，无审核/审核员功能；
- 没有历史记录/收藏/语音输入；当前会话仅在内存，退出页面即丢；
- 不能替代医生；急症会由服务端返回安全提示；
- 没有 AppID 和 HTTPS 域名时只能本地调试，不能发布或真机预览。

## 六、自动上传（拿到 AppID + 上传密钥后）

微信不给个人开发者“免审核自动发布”的 API；可以自动化的是“上传代码 / 生成预览二维码”，
提交审核和最终发布仍要在微信公众平台由管理员操作。

1. 微信公众平台 → 开发管理 → 开发设置 → 小程序代码上传 → 生成并下载上传密钥 `.key`；
2. 把执行机器公网 IP 加入上传密钥 IP 白名单；
3. 把 `config.js` 改成 HTTPS 域名，`project.config.json` 的 `appid` 改成你的 AppID；
4. 在本机运行：

```powershell
cd D:\script\ai\answer-agent
npm install --no-save miniprogram-ci
$env:WECHAT_APPID='wx你的AppID'
$env:WECHAT_PRIVATE_KEY='D:\path\to\private.key'
$env:WECHAT_VERSION='1.0.0'
$env:WECHAT_DESC='Health Agent 首版'
node scripts\wechat-ci.mjs
```

可选预览二维码：

```powershell
$env:WECHAT_ACTION='preview'
node scripts\wechat-ci.mjs
```

成功后到微信公众平台 → 版本管理 → 开发版本 → 提交审核 → 审核通过 → 发布。

## 七、云开发路线（当前 AppID 已切到 `wxbe4f6b8b708dde8d`）

云开发路线不需要 HTTPS 域名，走 `wx.cloud.callFunction('healthProxy')`。

**需要你本人操作：**

1. 打开微信开发者工具并登录，导入 `wechat-miniprogram`；
2. 点「云开发」→ 开通云开发 → 创建环境，记下环境 ID（形如 `cloud1-xxxxxxxx`）；
3. 在微信开发者工具中右键 `cloudfunctions/healthProxy` →「上传并部署：云端安装依赖」；
4. 在云开发控制台把 `healthProxy` 的超时时间调到 **60 秒**（默认 3 秒，DSH 回答约 20–60 秒，必须调）；
5. 把环境 ID 填到 `config.js` 的 `CLOUD_ENV`：

```js
module.exports = {
  USE_CLOUD: true,
  CLOUD_ENV: 'cloud1-xxxxxxxx',
  BASE_URL: 'http://101.42.44.195:8787'
};
```

6. 重新编译，进入登录页，用 `user` 账号登录。

说明：

- `CLOUD_ENV` 为空时，代码自动回退到 `BASE_URL` 直连（仅开发者工具、勾选“不校验合法域名”时可用）；
- 填写 `CLOUD_ENV` 后走云函数，不再需要 request 合法域名；
- 云函数 `healthProxy` 会请求 `http://101.42.44.195:8787`，需要服务器和 8787 端口可达；
- 云函数代码在 `cloudfunctions/healthProxy/index.js`，只代理 login/kbs/ask/logout，不暴露 admin/审核接口；
- 云环境创建和云函数部署需要你的微信登录态；当前 CLI 服务端口关闭，无法自动化，需在开发者工具里操作或开启服务端口后由我继续。
