import test from 'node:test';
import assert from 'node:assert/strict';
import { assessHealthQuestion } from '../src/health-safety.mjs';

test('健康安全边界：红旗与用药/诊断拦截', () => {
  assert.equal(assessHealthQuestion('胸痛伴出汗怎么办').reason, 'HEALTH_RED_FLAG');
  assert.equal(assessHealthQuestion('孩子高热抽搐').reason, 'HEALTH_RED_FLAG');
  assert.equal(assessHealthQuestion('高血压药吃几片').reason, 'HEALTH_BOUNDARY');
  assert.equal(assessHealthQuestion('我是不是得了糖尿病').reason, 'HEALTH_BOUNDARY');
  assert.equal(assessHealthQuestion('高血压对血管有什么影响').block, false);
});
