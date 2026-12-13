const form = document.getElementById('login-form');
const err = document.getElementById('login-error');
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
