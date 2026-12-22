const form = document.getElementById('login-form');
const err = document.getElementById('login-error');
const passwordInput = document.getElementById('password');
const togglePassword = document.getElementById('toggle-password');
togglePassword.addEventListener('click', () => {
  const show = passwordInput.type === 'password';
  passwordInput.type = show ? 'text' : 'password';
  togglePassword.textContent = show ? '隐藏' : '显示';
  togglePassword.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  togglePassword.setAttribute('aria-pressed', String(show));
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  err.textContent = '';
  const body = { username: document.getElementById('username').value.trim(), password: document.getElementById('password').value };
  try {
    const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '登录失败');
    location.href = '/';
  } catch (e2) { err.textContent = e2.message; }
});
fetch('/api/auth/me', { credentials: 'same-origin' }).then((r) => r.json()).then((d) => { if (d.user) location.href = '/'; }).catch(() => {});
