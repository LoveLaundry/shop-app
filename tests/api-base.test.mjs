import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/api/baseUrl.ts', import.meta.url), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
const { apiBaseUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`
)

test('production API requests use same-origin proxies for cookie sessions', () => {
  assert.equal(apiBaseUrl('/api/user', 'https://user.example.test', true), '/api/user')
  assert.equal(apiBaseUrl('/api/bills', 'https://bills.example.test', true), '/api/bills')
})

test('development can still use a configured remote API', () => {
  assert.equal(apiBaseUrl('/api/user', 'http://localhost:8002', false), 'http://localhost:8002')
  assert.equal(apiBaseUrl('/api/user', undefined, false), '/api/user')
})
