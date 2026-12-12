import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

/** Load the session module without adding a test runner. */
async function loadSession() {
  const path = new URL('../src/session.ts', import.meta.url)
  const source = readFileSync(path, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`)
}

// Minimal localStorage stand-in; session.ts touches nothing else.
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
}

const s = await loadSession()

function fakeJwt(expSeconds) {
  const payload = Buffer.from(JSON.stringify({ exp: expSeconds })).toString('base64url')
  return `h.${payload}.s`
}

test('writeSession stores no token — only the non-secret envelope', () => {
  s.clearSession()
  const session = s.writeSession({
    user: { name: 'Front Desk', role: 'SHOP_STAFF', clientName: 'Corner Shop' },
    expiresAt: 1800000000000,
  })
  assert.ok(session.sid)
  const raw = store.get('ll_shop_session') ?? ''
  assert.equal(raw.includes('token'), false)
  assert.equal(JSON.parse(raw).user.clientName, 'Corner Shop')
})

test('a legacy session carrying a JWT is migrated: token dropped, expiry kept', () => {
  s.clearSession()
  const expMs = 1800000000000
  store.set(
    'll_shop_session',
    JSON.stringify({ token: fakeJwt(expMs / 1000), user: { name: 'Old', role: 'SHOP_STAFF' } }),
  )
  const session = s.readSession()
  assert.ok(session)
  assert.equal(session.expiresAt, expMs)
  assert.equal(session.user.name, 'Old')
  assert.equal((store.get('ll_shop_session') ?? '').includes('"token"'), false)
})

test('expiresAtFromToken decodes exp and tolerates garbage', () => {
  assert.equal(s.expiresAtFromToken(fakeJwt(1800000000)), 1800000000000)
  assert.equal(s.expiresAtFromToken('not-a-jwt'), null)
  assert.equal(s.expiresAtFromToken(null), null)
})

test('isSessionExpired only fires on a known past expiry', () => {
  const user = { name: 'x', role: 'r' }
  assert.equal(s.isSessionExpired({ sid: 's', user, expiresAt: Date.now() - 1 }), true)
  assert.equal(s.isSessionExpired({ sid: 's', user, expiresAt: Date.now() + 60000 }), false)
  assert.equal(s.isSessionExpired({ sid: 's', user, expiresAt: null }), false)
  assert.equal(s.isSessionExpired(null), false)
})

test('sessionScope is stable per login and anonymous when signed out', () => {
  s.clearSession()
  assert.equal(s.sessionScope(), 'anonymous')
  const first = s.writeSession({ user: { name: 'A', role: 'r' }, expiresAt: null })
  assert.equal(s.sessionScope(), first.sid)
  s.writeSession({ ...s.readSession(), expiresAt: 123 })
  assert.equal(s.sessionScope(), first.sid)
  s.clearSession()
})
