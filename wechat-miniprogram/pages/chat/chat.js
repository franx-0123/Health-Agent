const api = require('../../utils/api.js');

const QUICK = [
  { icon: '❤️', name: '高血压对血管的影响', desc: '机制、血管内皮与斑块', q: '高血压对血管有什么影响' },
  { icon: '🩸', name: '胰岛素抵抗与血糖', desc: '血糖、胰岛素与代谢', q: '胰岛素抵抗和血糖有什么关系' },
  { icon: '🦶', name: '尿酸高与痛风', desc: '饮食、嘌呤与发作', q: '尿酸高与痛风怎么饮食' },
  { icon: '🌙', name: '睡眠与昼夜节律', desc: '光照、皮质醇与修复', q: '睡眠不好和昼夜节律有什么关系' }
];

const STYLES = [
  { id: 'standard', label: '标准' },
  { id: 'yujie', label: '御姐' },
  { id: 'mengnan', label: '猛男' },
  { id: 'loli', label: '萝莉' },
  { id: 'girlfriend', label: '女朋友' }
];

function citationCount(answer) {
  let n = 0;
  for (const sec of answer.sections || []) {
    for (const it of sec.items || []) {
      n += (it.citations || []).length + (it.sources || []).length;
    }
  }
  return n;
}

function evidenceLabel(show, count) {
  return show ? '收起依据' : `查看依据（${count} 条）`;
}

function withMainTexts(answer) {
  const summary = String(answer.summary || '').trim();
  const mainTexts = [];
  for (const sec of answer.sections || []) {
    for (const it of sec.items || []) {
      const text = String(it.text || '').trim();
      if (text && !summary.includes(text.slice(0, 24)) && !mainTexts.includes(text)) mainTexts.push(text);
    }
  }
  return { ...answer, mainTexts };
}

Page({
  data: {
    kbs: [],
    kbIndex: 0,
    kb: 'primary',
    kbName: '健康知识库',
    styles: STYLES,
    styleIndex: 0,
    style: 'standard',
    styleLabel: '标准',
    messages: [],
    input: '',
    loading: false,
    intoView: '',
    user: null,
    quickTopics: QUICK,
    error: ''
  },

  onLoad() {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    const app = getApp();
    this.setData({ user: app.globalData.user || wx.getStorageSync(api.USER_KEY) || null });
    this.loadKbs();
  },

  async loadKbs() {
    try {
      const res = await api.getKbs();
      const kbs = Array.isArray(res.items) ? res.items : [];
      if (!kbs.length) return;
      let idx = kbs.findIndex((x) => x.id === res.primary);
      if (idx < 0) idx = 0;
      this.setData({ kbs, kbIndex: idx, kb: kbs[idx].id, kbName: kbs[idx].name });
    } catch (err) {
      if (err && err.code === 403 && err.mustChange) {
        this.setData({ error: err.message });
        wx.showModal({
          title: '需要先改密',
          content: err.message,
          showCancel: false,
          success: () => {
            api.clearSession();
            wx.reLaunch({ url: '/pages/login/login' });
          }
        });
        return;
      }
      wx.showToast({ title: err && err.message ? err.message : '知识库加载失败', icon: 'none', duration: 2500 });
    }
  },

  onKbChange(e) {
    const idx = Number(e.detail.value);
    const kb = this.data.kbs[idx];
    if (!kb) return;
    this.setData({ kbIndex: idx, kb: kb.id, kbName: kb.name });
  },

  onStyleChange(e) {
    const idx = Number(e.detail.value);
    const s = STYLES[idx];
    if (!s) return;
    this.setData({ styleIndex: idx, style: s.id, styleLabel: s.label });
  },

  onInput(e) {
    this.setData({ input: e.detail.value });
  },

  onQuick(e) {
    const q = e.currentTarget.dataset.q;
    if (q) this.sendQuestion(q);
  },

  onSend() {
    this.sendQuestion(this.data.input);
  },

  async sendQuestion(raw) {
    const question = String(raw || '').trim();
    if (!question || this.data.loading) return;
    const seq = (this.msgSeq || 0) + 1;
    this.msgSeq = seq;
    const userMsg = { id: seq, role: 'user', text: question };
    const messages = this.data.messages.concat([userMsg]);
    this.setData({ messages, input: '', loading: true, intoView: 'bottom-anchor', error: '' });

    try {
      const answer = withMainTexts(await api.ask(question, this.data.kb, this.data.style));
      const assistantId = seq + 1;
      this.msgSeq = assistantId;
      const count = citationCount(answer);
      const next = this.data.messages.concat([{
        id: assistantId,
        role: 'assistant',
        answer,
        showEvidence: false,
        citationCount: count,
        evidenceLabel: evidenceLabel(false, count)
      }]);
      this.setData({ messages: next, loading: false, intoView: 'msg-' + assistantId });
    } catch (err) {
      this.setData({ loading: false });
      if (err && err.code === 401) return;
      const msg = err && err.message ? err.message : '回答失败，请稍后重试';
      wx.showToast({ title: msg, icon: 'none', duration: 3000 });
    }
  },

  onNewChat() {
    this.setData({ messages: [], intoView: '', input: '', error: '' });
  },

  onToggleEvidence(e) {
    const id = Number(e.currentTarget.dataset.id);
    const messages = this.data.messages.map((m) => {
      if (m.id !== id) return m;
      const show = !m.showEvidence;
      return { ...m, showEvidence: show, evidenceLabel: evidenceLabel(show, m.citationCount || 0) };
    });
    this.setData({ messages });
  },

  onLogout() {
    wx.showModal({
      title: '退出登录',
      content: '确定退出当前账号吗？',
      success: async (res) => {
        if (!res.confirm) return;
        await api.logout();
        wx.reLaunch({ url: '/pages/login/login' });
      }
    });
  }
});
