import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuthService } from '../src/auth.mjs';

test('账号管理：创建/登录/停用后拒绝', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jwiki-auth-'));
  const auth = new AuthService({ dataDir: dir, adminPassword: 'admin-pass-1' });
  const created = auth.createUser({ username: 'alice', name: 'Alice', role: 'reviewer', password: 'alice-pass-1' });
  assert.equal(created.role, 'reviewer');
  assert.equal(auth.listUsers().length, 4);
  assert.ok(auth.login('alice', 'alice-pass-1', '1.1.1.1').token);

  auth.updateUser(created.id, { disabled: true });
  assert.throws(() => auth.login('alice', 'alice-pass-1', '1.1.1.1'), /用户名或密码错误/);
  assert.throws(() => auth.createUser({ username: 'ALICE', password: 'another-pass' }), /账号已存在/);
});
