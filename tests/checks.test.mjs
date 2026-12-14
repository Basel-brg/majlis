import test from 'node:test'
import assert from 'node:assert/strict'
import { testResult } from '../src/main/checks.ts'
for (const [log, code, status, reason] of [
  ['sh: vitest: command not found', 127, 'skipped', 'dependencies'],
  ["Cannot find package 'jest'", 1, 'skipped', 'dependencies'],
  ["ModuleNotFoundError: No module named 'requests'", 1, 'skipped', 'dependencies'],
  ["Cannot find module './index'", 1, 'failed'],
  ['Ran 0 tests', 0, 'skipped', 'empty'],
  ['operation not permitted', 1, 'skipped', 'environment'],
  ['ERR_ASSERTION', 1, 'failed'],
  ['# tests 3', 0, 'pass'],
])
  test('Review result ' + log, () => {
    const check = testResult('test', code, log)
    assert.equal(check.status, status)
    assert.equal(check.reason, reason)
  })
test('Timeout and cancellation take priority over exit codes', () => {
  assert.equal(testResult('test', 0, '', true).reason, 'timeout')
  assert.equal(testResult('test', 0, '', false, true).reason, 'cancelled')
})
