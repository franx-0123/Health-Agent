const api = require('../../utils/api.js');

Page({
  data: {
    username: '',
    password: '',
    showPassword: false,
    loading: false,
    error: ''
  },

  onLoad() {
    if (api.getToken()) {
      wx.reLaunch({ url: '/pages/chat/chat' });
    }
  },

  onUsername(e) {
    this.setData({ username: e.detail.value, error: '' });
  },

  onPassword(e) {
    this.setData({ password: e.detail.value, error: '' });
  },

  onTogglePassword() {
    this.setData({ showPassword: !this.data.showPassword });
  },

  async onLogin() {
    const username = String(this.data.username || '').trim();
    const password = String(this.data.password || '');
    if (!username || !password) {
      this.setData({ error: '请输入账号和密码' });
      return;
    }
    if (this.data.loading) return;
    this.setData({ loading: true, error: '' });
    try {
      await api.login(username, password);
      wx.reLaunch({ url: '/pages/chat/chat' });
    } catch (err) {
      this.setData({ error: err && err.message ? err.message : '登录失败，请稍后重试' });
    } finally {
      this.setData({ loading: false });
    }
  }
});
