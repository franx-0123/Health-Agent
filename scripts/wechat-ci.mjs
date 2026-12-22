#!/usr/bin/env node
/**
 * Health Agent 微信小程序自动上传（miniprogram-ci）。
 *
 * 前置：
 *   1) 微信公众平台已创建小程序，拿到 AppID；
 *   2) 开发管理 → 开发设置 → 小程序代码上传 → 生成上传密钥，下载 .key 文件；
 *   3) 上传密钥 IP 白名单加入执行机器公网 IP（或公司出口 IP）；
 *   4) HTTPS 域名已配置到小程序后台「request 合法域名」，且 wechat-miniprogram/config.js 已改为该 HTTPS 域名。
 *
 * 用法：
 *   npm install --no-save miniprogram-ci
 *   $env:WECHAT_APPID='wx...'
 *   $env:WECHAT_PRIVATE_KEY='D:\path\to\private.key'
 *   $env:WECHAT_VERSION='1.0.0'
 *   $env:WECHAT_DESC='Health Agent 首版'
 *   node scripts/wechat-ci.mjs
 *
 * 注意：miniprogram-ci 只能上传/预览；提交审核、发布仍需在小程序后台由管理员确认，
 * 或使用微信后台 API（需要 AppSecret/审核权限）。本脚本不绕过微信审核。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const appid = String(process.env.WECHAT_APPID || '').trim();
const privateKeyPath = String(process.env.WECHAT_PRIVATE_KEY || '').trim();
const projectPath = path.resolve(process.env.WECHAT_PROJECT_PATH || 'wechat-miniprogram');
const version = String(process.env.WECHAT_VERSION || '1.0.0').trim();
const desc = String(process.env.WECHAT_DESC || 'Health Agent').trim();
const action = String(process.env.WECHAT_ACTION || 'upload').trim();

if (!appid || !appid.startsWith('wx')) {
  console.error('缺少 WECHAT_APPID（应形如 wx...）');
  process.exit(2);
}
if (!privateKeyPath || !fs.existsSync(privateKeyPath)) {
  console.error('缺少 WECHAT_PRIVATE_KEY（小程序后台下载的上传密钥 .key 文件）');
  process.exit(2);
}
if (!fs.existsSync(path.join(projectPath, 'project.config.json'))) {
  console.error(`找不到小程序工程：${projectPath}`);
  process.exit(2);
}

const configText = fs.readFileSync(path.join(projectPath, 'config.js'), 'utf8');
if (/http:\/\//.test(configText)) {
  console.error('config.js 仍是 http://，微信正式版会拒绝。请先改成已备案 HTTPS 域名。');
  process.exit(3);
}

let ci;
try {
  ci = (await import('miniprogram-ci')).default;
} catch {
  console.error('未安装 miniprogram-ci。请先运行：npm install --no-save miniprogram-ci');
  process.exit(4);
}

const project = new ci.Project({
  appid,
  type: 'miniProgram',
  projectPath,
  privateKeyPath,
  ignores: ['node_modules/**/*', '**/*.md'],
});

const setting = {
  es6: true,
  es7: true,
  minify: true,
  autoAudits: false,
  urlCheck: true,
  uploadWithSourceMap: true,
};

try {
  if (action === 'preview') {
    const qr = await ci.preview({
      project,
      desc,
      setting,
      qrcodeFormat: 'image',
      qrcodeOutputDest: path.resolve('artifacts', 'wechat-preview.png'),
      onProgressUpdate: (info) => console.log('[preview]', info),
    });
    console.log('preview uploaded:', qr && qr.subPackageInfo ? qr.subPackageInfo : qr);
  } else {
    const result = await ci.upload({
      project,
      version,
      desc,
      setting,
      onProgressUpdate: (info) => console.log('[upload]', info),
    });
    console.log('upload result:', JSON.stringify(result, null, 2));
    console.log('下一步：登录微信公众平台 → 版本管理 → 开发版本 → 提交审核 → 审核通过后发布。');
  }
} catch (e) {
  console.error('上传失败：', e && e.message ? e.message : e);
  process.exit(1);
}
