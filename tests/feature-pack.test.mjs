import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

/** Load a dependency-free TypeScript module without adding a test runner. */
async function loadTs(relativePath) {
  const path = new URL(`../src/features/feature-pack/${relativePath}`, import.meta.url)
  const source = readFileSync(path, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`)
}

const u = await loadTs('utils.ts')
const { FEATURE_MANIFEST, filterFeatures } = await loadTs('manifest.ts')

test('manifest has exactly 100 uniquely numbered entries', () => {
  assert.equal(FEATURE_MANIFEST.length, 100)
  assert.equal(new Set(FEATURE_MANIFEST.map((f) => f.id)).size, 100)
  assert.deepEqual(FEATURE_MANIFEST.map((f) => f.id), Array.from({ length: 100 }, (_, i) => i + 1))
  assert.equal(filterFeatures('pagination', 'Tables').length > 0, true)
  assert.equal(filterFeatures('', 'Shell').length > 0, true)
})

test('association candidates preserve only fields the server returned', () => {
  const [row] = u.normalizeAssociations([{ laundry_id: 'L1', laundry_name: 'Central' }])
  assert.equal(row.status, null)
  assert.equal(row.role_id, null)
  assert.equal(row.client_type, 'SHOP')
  assert.equal(u.isActiveAssociation(row), true)
  assert.equal(u.associationStatusLabel(row), 'Status pending verification')
  assert.equal(u.associationRoleLabel(row), 'Role not supplied')
  assert.equal(u.isActiveAssociation({ ...row, status: 'SUSPENDED' }), false)
  assert.equal(u.associationStatusLabel({ ...row, status: 'SUSPENDED' }), 'SUSPENDED')
  assert.equal(u.associationRoleLabel({ ...row, role_id: 'SHOP_ADMIN' }), 'Shop admin')
  assert.equal(u.normalizeAssociations(null).length, 0)
})

test('generic entity roles are rejected and shop roles are normalised', () => {
  for (const role of ['ADMIN', 'MANAGER', 'STAFF', 'USER']) assert.equal(u.isGenericRole(role), true)
  assert.equal(u.isShopRole('SHOP_ADMIN'), true)
  assert.equal(u.isShopRole('ADMIN'), false)
  assert.equal(u.normalizeRole('ADMIN'), 'SHOP_STAFF')
  assert.equal(u.normalizeRole('SHOP_ADMIN'), 'SHOP_ADMIN')
  assert.equal(u.friendlyRole('shop_staff'), 'Shop staff')
})

test('received counts are derived only from items[].received_qty', () => {
  const order = {
    items: [
      { item_name: 'Sheets', client_qty: 10, received_qty: 7 },
      { item_name: 'Sheets', client_qty: 5, received_qty: 2 },
      { item_name: 'Towels', quantity: 4 },
    ],
  }
  assert.equal(u.receivedPiecesFromItems(order.items), 9)
  assert.equal(u.receivedPiecesFromItems(null), 0)
  const aggregate = u.aggregateItems(order.items)
  assert.equal(aggregate.sent, 19)
  assert.equal(aggregate.received, 9)
  assert.equal(aggregate.lines, 3)
  assert.equal(aggregate.byName.find((line) => line.name === 'Sheets').received, 9)
})

test('null and wrapped item collections are normalised', () => {
  assert.equal(u.normalizeItems(null).length, 0)
  assert.equal(u.normalizeItems({ items: [{ a: 1 }] }).length, 1)
  assert.equal(u.normalizeItems({ lines: [{ a: 1 }] }).length, 1)
})

test('pagination clamps stale pages and reports the real range', () => {
  assert.deepEqual(u.pageRange(9, 25, 60), { page: 2, pageCount: 3, start: 51, end: 60, total: 60 })
  assert.deepEqual(u.pageRange(-3, 25, 0), { page: 0, pageCount: 1, start: 0, end: 0, total: 0 })
  assert.deepEqual(u.paginate(['a', 'b', 'c'], 7, 2), ['c'])
})

test('table empty states separate filtered and server pages from an empty account', () => {
  assert.equal(u.tableEmptyKind({ rowCount: 50, visibleCount: 50, filtersActive: false }), 'none')
  // A page-local filter that hides every row is not an empty account.
  assert.equal(u.tableEmptyKind({ rowCount: 50, visibleCount: 0, filtersActive: true }), 'filtered')
  // Local paging can leave a page with no rows while rows exist.
  assert.equal(u.tableEmptyKind({ rowCount: 50, visibleCount: 0, filtersActive: false }), 'page')
  // A stale or out-of-range server page is not an empty account either.
  assert.equal(u.tableEmptyKind({ rowCount: 0, visibleCount: 0, filtersActive: false, serverTotal: 120 }), 'page')
  // Only a genuinely empty result may use the page's "nothing yet" copy.
  assert.equal(u.tableEmptyKind({ rowCount: 0, visibleCount: 0, filtersActive: false, serverTotal: 0 }), 'empty')
  assert.equal(u.tableEmptyKind({ rowCount: 0, visibleCount: 0, filtersActive: true }), 'empty')
})

test('filter, sort and duplicate detection work on plain rows', () => {
  const rows = [
    { id: '1', name: 'Sheet', status: 'DRAFT', date: '2026-01-02T10:00:00Z', qty: 2 },
    { id: '2', name: 'Towel', status: 'PAID', date: '2026-02-02T10:00:00Z', qty: 5 },
    { id: '3', name: 'sheet', status: 'DRAFT', date: '2026-03-02T10:00:00Z', qty: 1 },
  ]
  assert.deepEqual(u.filterRows(rows, { search: 'sheet', searchable: [(r) => r.name] }).map((r) => r.id), ['1', '3'])
  assert.deepEqual(u.filterRows(rows, { status: 'paid', statusOf: (r) => r.status }).map((r) => r.id), ['2'])
  assert.deepEqual(u.filterRows(rows, {
    dateFrom: '2026-02-01', dateTo: '2026-02-28', dateOf: (r) => r.date,
  }).map((r) => r.id), ['2'])
  assert.deepEqual(u.sortRows(rows, 'qty', 'asc', (r, k) => r[k]).map((r) => r.qty), [1, 2, 5])
  assert.deepEqual(u.duplicateKeys(rows, (r) => r.name), ['sheet'])
})

test('errors, cache keys, exports and guards are deterministic', () => {
  assert.match(u.normalizeError({ response: { status: 403 } }), /does not have access/)
  assert.match(u.normalizeError({ code: 'ECONNABORTED' }), /took too long/)
  assert.match(u.normalizeError({ response: { status: 404 } }), /not available/)
  assert.notEqual(u.cacheKey('shop-a', '/orders'), u.cacheKey('shop-b', '/orders'))
  assert.equal(u.toCsv([{ a: 'x,y', b: 'say "hi"' }], [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }]), 'A,B\r\n"x,y","say ""hi"""')
  assert.equal(u.retryDelay(10, 300, 4000), 4000)
  assert.equal(u.isRetryableStatus(500), true)
  assert.equal(u.isRetryableStatus(400), false)
  assert.equal(u.isResponseTooLarge('x'.repeat(30), 10), true)
  assert.match(u.makeIdempotencyKey('shop-order'), /^shop-order-/)
})

test('money and order-result helpers use only returned values', () => {
  assert.match(u.formatMoney(1234.5, 'LKR'), /1,234\.50/)
  assert.equal(u.formatMoney('not-a-number', 'LKR'), '—')
  assert.match(u.formatMoney(12, 'not a code'), /^LKR/)
  // A missing amount must never be shown as a zero balance.
  assert.equal(u.formatMoney(null, 'LKR'), '—')
  assert.equal(u.formatMoney(undefined, 'LKR'), '—')
  assert.equal(u.formatMoney('  ', 'LKR'), '—')
  assert.match(u.formatMoney(0, 'LKR'), /0\.00/)
  assert.match(u.formatMoney('0', 'LKR'), /0\.00/)
  assert.deepEqual(u.extractOrderResult({ id: 'A1', status: 'DRAFT' }), { id: 'A1', status: 'DRAFT' })
  assert.deepEqual(u.extractOrderResult({ order: { order_id: 'B2', order_status: 'RECEIVED' } }), { id: 'B2', status: 'RECEIVED' })
  assert.deepEqual(u.extractOrderResult(null), {})
  assert.equal(u.responseSizeBytes('abc'), 5)
  assert.equal(u.isResponseTooLarge({ value: 'x'.repeat(20) }, 10), true)
})

test('session and form helpers cover expiry, strength and validation', () => {
  const expired = `${btoa(JSON.stringify({ exp: 1 }))}.sig`
  assert.equal(u.sessionRemainingMs(expired), 0)
  assert.equal(u.sessionRemainingMs(null), 0)
  assert.equal(u.passwordStrength('a').score, 0)
  assert.equal(u.passwordStrength('Str0ng!pass').score, 4)
  assert.equal(Object.keys(u.validateLogin('ab', '')).length, 2)
  assert.equal(Object.keys(u.validateOrderLines([{ item_name: '', quantity: '0', unit: 'pcs' }])).length, 2)
  assert.equal(Object.keys(u.validateAccessRequest({ name: 'A', email: 'bad', laundry: 'L', reason: 'short' })).length, 4)
  assert.equal(u.isOrderLineValid({ item_name: 'Sheet', quantity: '3', unit: 'pcs' }), true)
  assert.equal(u.formatNumber(1234.5, 1).length > 0, true)
  assert.equal(u.statusTone('PAID'), 'positive')
  assert.equal(u.bulkLabel(2), '2 rows selected')
})

test('payment amounts are validated in cents against the outstanding balance', () => {
  // Empty, zero, negative and non-numeric input never reach the API.
  for (const raw of ['', '   ', '0', '-5', 'abc', 'NaN', 'Infinity']) {
    assert.equal(u.validatePaymentAmount(raw, 100).valid, false, `expected ${JSON.stringify(raw)} to be rejected`)
  }
  // A bill with no balance (or an unusable one) offers nothing to pay.
  assert.equal(u.validatePaymentAmount('10', 0).valid, false)
  assert.equal(u.validatePaymentAmount('10', Number.NaN).valid, false)
  // Exactly the balance is payable, and float noise below it is not rejected.
  assert.deepEqual(u.validatePaymentAmount('100', 100), { valid: true, amount: 100 })
  assert.deepEqual(u.validatePaymentAmount('50.25', 100), { valid: true, amount: 50.25 })
  assert.equal(u.validatePaymentAmount('99.999', 100).valid, true)
  // One cent over the balance must be rejected, not tolerated.
  assert.equal(u.validatePaymentAmount('100.01', 100).valid, false)
  assert.equal(u.validatePaymentAmount('100.009', 100).valid, false)
  assert.equal(u.validatePaymentAmount('101', 100).valid, false)
  // The message names the balance in the bill's currency.
  assert.match(u.validatePaymentAmount('101', 100, 'LKR').error, /100\.00/)
})

test('local queue scope separates shop accounts and deduplicates retries', () => {
  const first = u.shopAccountScope({ laundry: 'L1', clientName: 'Central Shop', name: 'shop-a' })
  const second = u.shopAccountScope({ laundry: 'L1', clientName: 'Central Shop', name: 'shop-b' })
  assert.notEqual(first, second)
  assert.match(first, /L1/)
  assert.match(first, /Central Shop/)
  assert.equal(u.shopAccountScope(null), 'signed-out')

  const rows = [
    { id: 'order-1', createdAt: 10, label: 'first' },
    { id: 'order-1', createdAt: 20, label: 'retry' },
    { id: 'order-2', createdAt: 5, label: 'other' },
  ]
  const deduped = u.dedupeById(rows)
  assert.equal(deduped.length, 2)
  assert.equal(deduped.find((row) => row.id === 'order-1').label, 'retry')
})
