import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROLES = ['user', 'reviewer', 'medical_reviewer', 'admin'];
const COOKIE = 'jwiki_session';
const SESSION_MS = 8 * 60 * 60 * 1000;

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(password), salt, 64).toString('hex') };
}
function verifyPassword(password, salt, hash) {
  const got = crypto.scryptSync(String(password), salt, 64);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
function id() { return `u_${crypto.randomBytes(6).toString('hex')}`; }

export class AuthService {
  constructor({ dataDir, adminPassword = '', reviewerPassword = '', userPassword = '' } = {}) {
    ensureDir(dataDir);
    this.file = path.join(dataDir, 'users.json');
    this.sessions = new Map();
    this.loginAttempts = new Map();
    this._seed({ adminPassword, reviewerPassword, userPassword });
  }

  _seed(passwords) {
    if (fs.existsSync(this.file)) {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(data.users) && data.users.length) return;
    }
    if (!passwords.adminPassword) throw new Error('JWIKI_ADMIN_PASSWORD required for first run');
    const randomPassword = () => crypto.randomBytes(12).toString('base64url');
    const reviewerPassword = passwords.reviewerPassword || randomPassword();
    const userPassword = passwords.userPassword || randomPassword();
    const now = new Date().toISOString();
    const seeds = [
      ['admin', '管理员', 'admin', passwords.adminPassword],
      ['reviewer', '审核员', 'reviewer', reviewerPassword],
      ['user', '普通用户', 'user', userPassword],
    ];
    const users = seeds.map(([username, name, role, password]) => {
      const p = hashPassword(password);
      return { id: id(), username, name, role, salt: p.salt, password_hash: p.hash, must_change: String(password).length < 12, created_at: now };
    });
    fs.writeFileSync(this.file, JSON.stringify({ users }, null, 2) + '\n', { mode: 0o600 });
    fs.chmodSync(this.file, 0o600);
  }

  _users() { return JSON.parse(fs.readFileSync(this.file, 'utf8')).users; }
  _save(users) { fs.writeFileSync(this.file, JSON.stringify({ users }, null, 2) + '\n', { mode: 0o600 }); }

  publicUser(u) { return u ? { id: u.id, username: u.username, name: u.name, role: u.role, disabled: Boolean(u.disabled), must_change: Boolean(u.must_change) } : null; }

  find(username) { return this._users().find((u) => u.username === username) || null; }

  listUsers() { return this._users().map((u) => this.publicUser(u)); }

  createUser({ username, name, role = 'user', password }) {
    const clean = String(username || '').trim();
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(clean)) throw new Error('账号需 3–32 位字母/数字/._-');
    if (!ROLES.includes(role)) throw new Error('角色不合法');
    if (!password || String(password).length < 8) throw new Error('密码至少 8 位');
    const users = this._users();
    if (users.some((u) => u.username.toLowerCase() === clean.toLowerCase())) throw new Error('账号已存在');
    const p = hashPassword(password);
    const user = {
      id: id(), username: clean, name: String(name || clean).trim(), role,
      salt: p.salt, password_hash: p.hash, disabled: false, must_change: true, created_at: new Date().toISOString(),
    };
    users.push(user); this._save(users);
    return this.publicUser(user);
  }

  updateUser(userId, patch = {}) {
    const users = this._users();
    const u = users.find((x) => x.id === userId);
    if (!u) throw new Error('用户不存在');
    let passwordChanged = false;
    if (patch.name !== undefined) u.name = String(patch.name).trim() || u.name;
    if (patch.role !== undefined) {
      if (!ROLES.includes(patch.role)) throw new Error('角色不合法');
      u.role = patch.role;
    }
    if (patch.disabled !== undefined) u.disabled = Boolean(patch.disabled);
    if (patch.password !== undefined) {
      if (!patch.password || String(patch.password).length < 8) throw new Error('密码至少 8 位');
      const p = hashPassword(patch.password);
      u.salt = p.salt; u.password_hash = p.hash; u.must_change = true;
      passwordChanged = true;
    }
    if (patch.must_change !== undefined) u.must_change = Boolean(patch.must_change);
    u.updated_at = new Date().toISOString();
    this._save(users);
    if (u.disabled || passwordChanged) this.dropSessions(u.id);
    return this.publicUser(u);
  }

  dropSessions(userId) {
    for (const [token, s] of this.sessions) if (s.userId === userId) this.sessions.delete(token);
  }

  login(username, password, ip = '') {
    const key = String(ip || 'local');
    const now = Date.now();
    const rec = this.loginAttempts.get(key) || { count: 0, reset: now + 60_000 };
    if (now > rec.reset) { rec.count = 0; rec.reset = now + 60_000; }
    if (rec.count >= 8) throw new Error('登录尝试过多，请稍后再试');
    const u = this.find(String(username || '').trim());
    if (!u || u.disabled || !verifyPassword(password, u.salt, u.password_hash)) {
      rec.count++;
      this.loginAttempts.set(key, rec);
      throw new Error('用户名或密码错误');
    }
    rec.count = 0;
    this.loginAttempts.set(key, rec);
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, { userId: u.id, expires: Date.now() + SESSION_MS });
    return { token, user: this.publicUser(u) };
  }

  logout(token) { if (token) this.sessions.delete(token); }

  userFromRequest(req) {
    const token = this.tokenFromRequest(req);
    if (!token) return null;
    const s = this.sessions.get(token);
    if (!s) return null;
    if (s.expires < Date.now()) { this.sessions.delete(token); return null; }
    const u = this._users().find((x) => x.id === s.userId);
    return u && !u.disabled ? { ...this.publicUser(u), token } : null;
  }

  tokenFromRequest(req) {
    const bearer = String(req.headers.authorization || '');
    const bm = bearer.match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i);
    if (bm) return bm[1];
    const cookie = String(req.headers.cookie || '');
    const m = cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : null;
  }

  cookieHeader(token, { secure = false } = {}) {
    return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_MS / 1000)}${secure ? '; Secure' : ''}`;
  }

  clearCookie({ secure = false } = {}) { return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`; }

  changePassword(userId, oldPassword, newPassword, keepToken = '') {
    if (!newPassword || String(newPassword).length < 8) throw new Error('新密码至少 8 位');
    const users = this._users();
    const u = users.find((x) => x.id === userId);
    if (!u || !verifyPassword(oldPassword, u.salt, u.password_hash)) throw new Error('原密码错误');
    const p = hashPassword(newPassword);
    u.salt = p.salt; u.password_hash = p.hash; u.must_change = false;
    this._save(users);
    // 密码变更后让其他设备上的旧会话失效；保留当前请求的会话，避免刚改完就被登出。
    for (const [token, s] of this.sessions) {
      if (s.userId === userId && token !== keepToken) this.sessions.delete(token);
    }
    return this.publicUser(u);
  }

  roleAllows(user, roles) {
    if (!user) return false;
    if (roles.includes(user.role)) return true;
    if (user.role === 'admin') return true;
    return false;
  }
}

export { ROLES, COOKIE };
