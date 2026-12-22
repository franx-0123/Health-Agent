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
    if (config.USE_CLOUD && config.CLOUD_ENV && wx.cloud) {
      try {
        wx.cloud.init({ env: config.CLOUD_ENV || undefined, traceUser: true });
      } catch (e) {
        console.error('wx.cloud.init failed', e);
      }
    }
  }
});
