const config = require('./config.js');

App({
  globalData: {
    baseUrl: config.BASE_URL,
    token: '',
    user: null
  },
  onLaunch() {
    this.globalData.token = wx.getStorageSync('health_agent_token') || '';
    this.globalData.user = wx.getStorageSync('health_agent_user') || null;
  }
});
