// 开发调试：可直接用公网 IP + 8787（需在开发者工具勾选“不校验合法域名”）。
// 正式发布：微信要求 request 合法域名使用 HTTPS 且已备案，不能使用 IP；
// 请把这里改成 https://你的域名，并在小程序后台「开发管理 → 服务器域名」配置 request。
module.exports = {
  // 云开发模式：走云函数 healthProxy，不再需要 request 合法域名。
  // 需先在微信开发者工具开通云开发，并把环境 ID 填到 CLOUD_ENV；留空则使用默认环境。
  USE_CLOUD: true,
  CLOUD_ENV: 'increased-loon-d0gck4slxb3a1a2ea',
  BASE_URL: 'http://101.42.44.195:8787'
};
