const config = require('../config.js');

const TOKEN_KEY = 'health_agent_token';
const USER_KEY = 'health_agent_user';

function clearSession() {
  wx.removeStorageSync(TOKEN_KEY);
  wx.removeStorageSync(USER_KEY);
  const app = getApp();
  if (app) {
    app.globalData.token = '';
    app.globalData.user = null;
  }
}

function getToken() {
  return wx.getStorageSync(TOKEN_KEY) || '';
}

function cloudRequest(path, options = {}) {
  const { method = 'GET', data = {}, auth = true, skipAuthRedirect = false } = options;
  const map = {
    '/api/auth/login': 'login',
    '/api/auth/logout': 'logout',
    '/api/kbs': 'kbs',
    '/api/ask': 'ask',
  };
  const action = map[path];
  if (!action) {
    return Promise.reject({ code: 400, message: `云函数不支持该接口：${path}` });
  }
  if (!wx.cloud) {
    return Promise.reject({ code: 500, message: '当前基础库不支持云开发，请升级微信/开发者工具' });
  }
  const token = getToken();
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name: 'healthProxy',
      timeout: 60000,
      data: { action, ...data, ...(auth && token ? { token } : {}) },
      success(res) {
        const r = (res && res.result) || {};
        if (r.status === 401) {
          clearSession();
          if (!skipAuthRedirect) wx.reLaunch({ url: '/pages/login/login' });
          reject({ code: 401, message: '登录已过期，请重新登录' });
          return;
        }
        if (r.ok) {
          resolve(r.data || {});
          return;
        }
        if (r.status === 403 && r.must_change) {
          reject({ code: 403, mustChange: true, message: '该账号需要先修改初始密码，请先在网页端完成改密后再登录' });
          return;
        }
        reject({ code: r.status || 500, message: String(r.error || '云函数调用失败') });
      },
      fail(err) {
        const msg = err && err.errMsg ? err.errMsg : '云函数不可用';
        reject({ code: 0, message: `连接 Health Agent 云函数失败：${msg}` });
      }
    });
  });
}

function request(path, options = {}) {
  const { method = 'GET', data = {}, auth = true, skipAuthRedirect = false } = options;
  // 云环境未填写时自动回退到公网 IP 直连（仅开发者工具调试）；填写 CLOUD_ENV 后走云函数。
  if (config.USE_CLOUD && config.CLOUD_ENV) return cloudRequest(path, options);
  const token = getToken();
  return new Promise((resolve, reject) => {
    const header = { 'content-type': 'application/json' };
    if (auth && token) header.Authorization = `Bearer ${token}`;
    wx.request({
      url: `${config.BASE_URL}${path}`,
      method,
      data,
      header,
      timeout: 60000,
      success(res) {
        const body = res.data || {};
        if (res.statusCode === 401) {
          clearSession();
          if (!skipAuthRedirect) {
            wx.reLaunch({ url: '/pages/login/login' });
          }
          reject({ code: 401, message: '登录已过期，请重新登录' });
          return;
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body);
          return;
        }
        const message = body.detail || body.error || `请求失败（HTTP ${res.statusCode}）`;
        if (res.statusCode === 403 && body.must_change) {
          reject({ code: 403, mustChange: true, message: '该账号需要先修改初始密码，请先在网页端完成改密后再登录' });
          return;
        }
        reject({ code: res.statusCode, message: String(message) });
      },
      fail(err) {
        const msg = err && err.errMsg ? err.errMsg : '网络不可用';
        reject({ code: 0, message: `连接 Health Agent 失败：${msg}` });
      }
    });
  });
}

async function login(username, password) {
  const res = await request('/api/auth/login', {
    method: 'POST',
    data: { username, password },
    auth: false,
    skipAuthRedirect: true
  });
  if (!res.token) throw { code: 500, message: '服务端未返回登录令牌，请升级服务端' };
  wx.setStorageSync(TOKEN_KEY, res.token);
  wx.setStorageSync(USER_KEY, res.user || null);
  const app = getApp();
  if (app) {
    app.globalData.token = res.token;
    app.globalData.user = res.user || null;
  }
  return res;
}

async function logout() {
  try {
    await request('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
  } catch (e) {
    // 即使服务端失败也清本地会话
  }
  clearSession();
}

async function getKbs() {
  return request('/api/kbs');
}

async function ask(question, kb, style) {
  return request('/api/ask', {
    method: 'POST',
    data: { question, kb: kb || 'primary', deep: true, channel: 'wechat-miniprogram', style: style || 'standard' }
  });
}

module.exports = {
  TOKEN_KEY,
  USER_KEY,
  request,
  login,
  logout,
  getKbs,
  ask,
  clearSession,
  getToken
};
