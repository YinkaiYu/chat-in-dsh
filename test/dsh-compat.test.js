import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(path.join(project, 'package.json'), 'utf8'))

test('DSH 兼容范围覆盖 0.3 pre-release 且低于 0.4', () => {
  const range = pkg.engines?.dsh
  assert.equal(range, '>=0.1.7-alpha.1 <0.4.0-0')
  assert.equal(pkg.peerDependencies?.['@deepseek-ai/dsh'], range)
  // DSH 的 SemVer 检查按 pre-release 规则：0.3.0-rc.1 低于 0.4.0-0。
  assert.ok(range.includes('<0.4.0-0'))
})
