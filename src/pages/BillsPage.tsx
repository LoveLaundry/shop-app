import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, RefreshCw } from 'lucide-react'
import { dataApi } from '../api/client'
import { formatDate, formatMoney, useCachedQuery, useFeature, makeIdempotencyKey } from '../features/feature-pack'
import {
  DataTable,
  IconButton,
  LastUpdated,
  RetryInline,
  SkeletonRows,
  ToneChip,
  TooltipText,
  type TableColumn,
} from '../features/feature-pack/components'
import { aggregateItems, normalizeItems } from '../features/feature-pack/utils'
import { useGlobalRefresh, usePageShortcuts } from '../features/feature-pack/hooks'
import { PageHeader } from '../ui/kit'

interface ShopBill {
  id: string
  bill_number: string | null
  created_at: string | null
  delivery_date: string | null
  grand_total: number | string | null
  paid_amount: number | string | null
  balance: number | string | null
  payment_status: string
  status: string
  total_quantity?: number
  /** Used only when the API supplies it; otherwise formatMoney defaults to LKR. */
  currency?: string | null
}

interface BillLine {
  item_name?: string
  quantity?: number
  unit_price?: number
  amount?: number
}

interface PaymentRecord {
  amount: number | string
  payment_method?: string | null
  payment_date?: string | null
  recorded_at?: string | null
  reference?: string | null
  notes?: string | null
  recorded_by?: string | null
}

interface BillDetail extends ShopBill {
  items?: BillLine[]
  notes?: string | null
  payments?: PaymentRecord[]
}

interface Response {
  total: number
  items: ShopBill[]
}

const PAGE_SIZE = 25
const STATUSES = ['PENDING', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED']
const OUTSTANDING_STATUSES = new Set(['PENDING', 'ISSUED', 'PARTIALLY_PAID', 'OVERDUE'])

function amount(value: number | string | null | undefined): number {
  const parsed = typeof value === 'string' ? Number(value) : (value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

/** A real balance wins; if the API omits it, use only the statuses that mean due. */
function hasOutstandingBalance(bill: ShopBill): boolean {
  if (bill.balance !== null && bill.balance !== undefined && `${bill.balance}`.trim() !== '') {
    return amount(bill.balance) > 0
  }
  return OUTSTANDING_STATUSES.has(String(bill.payment_status ?? '').toUpperCase())
}

const PAYMENT_METHODS = ['BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE']

/** Records a payment the shop says it has made; the laundry still reconciles. */
function RecordPaymentForm({
  bill,
  currency,
  onRecorded,
}: {
  bill: ShopBill
  currency?: string | null
  onRecorded: () => void
}) {
  const { toast } = useFeature()
  const [open, setOpen] = useState(false)
  const [payAmount, setPayAmount] = useState('')
  const [method, setMethod] = useState('BANK_TRANSFER')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One key per opened form: a retry of the same submit dedupes server-side.
  const keyRef = useRef<string | null>(null)

  const balance = amount(bill.balance ?? (amount(bill.grand_total) - amount(bill.paid_amount)))
  if (balance <= 0) return null

  async function submit() {
    const value = Number(payAmount)
    if (!Number.isFinite(value) || value <= 0) {
      setError('Enter a payment amount greater than zero.')
      return
    }
    if (value > balance + 0.01) {
      setError(`Amount cannot exceed the outstanding balance of ${formatMoney(balance, currency ?? bill.currency)}.`)
      return
    }
    setBusy(true)
    setError(null)
    keyRef.current ??= makeIdempotencyKey('shop-payment')
    try {
      await dataApi.post(
        `/client-portal/shop/bills/${bill.id}/payments`,
        {
          amount: value,
          payment_method: method,
          payment_date: null,
          reference: reference.trim() || null,
          notes: notes.trim() || null,
        },
        { headers: { 'X-Idempotency-Key': keyRef.current } },
      )
      toast('Payment recorded. The laundry will reconcile it.', 'success')
      keyRef.current = null
      setOpen(false)
      setPayAmount('')
      setReference('')
      setNotes('')
      onRecorded()
    } catch (caught: unknown) {
      const status = (caught as { response?: { status?: number } })?.response?.status
      const detail = (caught as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(
        typeof detail === 'string' && detail
          ? detail
          : status === 409
            ? 'This bill was updated at the same time. Refresh and try again.'
            : 'The payment could not be recorded. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Record a payment
      </button>
    )
  }

  return (
    <form
      className="fp-payment-form"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <h4>Record a payment</h4>
      <div className="fp-payment-grid">
        <label>
          Amount ({currency ?? 'LKR'})
          <input
            className="field-input"
            type="number"
            min="0"
            step="0.01"
            max={balance}
            value={payAmount}
            onChange={(event) => setPayAmount(event.target.value)}
            required
          />
        </label>
        <label>
          Method
          <select className="field-input select-input" value={method} onChange={(event) => setMethod(event.target.value)}>
            {PAYMENT_METHODS.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}
          </select>
        </label>
        <label>
          Reference <span className="fp-muted">(optional)</span>
          <input className="field-input" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} />
        </label>
        <label>
          Notes <span className="fp-muted">(optional)</span>
          <input className="field-input" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} />
        </label>
      </div>
      {error ? <p className="fp-payment-error" role="alert">{error}</p> : null}
      <div className="fp-dialog-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Recording…' : `Record ${payAmount ? formatMoney(Number(payAmount) || 0, currency ?? bill.currency) : 'payment'}`}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** The drawer fetches only the bill the user opened. */
function BillDetailContent({ bill, onCopy }: { bill: ShopBill; onCopy: (value: string) => void }) {
  const { data, error, loading, reload } = useCachedQuery<BillDetail>(`/client-portal/shop/bills/${bill.id}`)
  const lines = normalizeItems(data?.items) as unknown as BillLine[]
  const totals = aggregateItems(data?.items)
  const payments = normalizeItems(data?.payments) as unknown as PaymentRecord[]
  const currency = data?.currency ?? bill.currency

  if (loading) return <SkeletonRows count={4} />
  if (error) return <RetryInline onRetry={reload} message={error} />

  return (
    <div className="fp-detail">
      <p className="text-xs uppercase tracking-wide text-slate-400">Bill</p>
      <div className="fp-detail-id">
        <p className="text-lg font-semibold text-slate-900">{data?.bill_number ?? bill.bill_number ?? bill.id}</p>
        <IconButton
          label={`Copy bill ID ${data?.bill_number ?? bill.bill_number ?? bill.id}`}
          icon={Copy}
          onClick={() => onCopy(data?.bill_number ?? bill.bill_number ?? bill.id)}
        />
      </div>
      <div className="fp-detail-grid">
        <div><span>Total</span><strong>{formatMoney(data?.grand_total ?? bill.grand_total, data?.currency ?? bill.currency)}</strong></div>
        <div><span>Paid</span><strong>{formatMoney(data?.paid_amount ?? bill.paid_amount, data?.currency ?? bill.currency)}</strong></div>
        <div><span>Balance</span><strong>{formatMoney(data?.balance ?? bill.balance, data?.currency ?? bill.currency)}</strong></div>
        <div><span>Raised</span><strong>{formatDate(data?.created_at ?? bill.created_at)}</strong></div>
      </div>
      <p className="fp-detail-subtitle">Line items · {totals.lines} lines · {totals.sent} pieces</p>
      {lines.length > 0 ? (
        <div className="data-table-wrap">
          <table className="data-table">
            <caption className="sr-only">Line items for bill {data?.bill_number ?? bill.id}</caption>
            <thead><tr><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Unit price</th><th scope="col">Amount</th></tr></thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={`${line.item_name ?? 'line'}-${index}`}>
                  <td>{line.item_name ?? '—'}</td>
                  <td className="tabular-nums">{line.quantity ?? ''}</td>
                  <td className="tabular-nums">{line.unit_price === undefined ? '—' : formatMoney(line.unit_price, data?.currency ?? bill.currency)}</td>
                  <td className="tabular-nums">{line.amount === undefined ? '—' : formatMoney(line.amount, data?.currency ?? bill.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="fp-muted">No line items recorded on this bill.</p>}
      {data?.notes ? <p className="fp-detail-notes">{data.notes}</p> : null}

      <p className="fp-detail-subtitle">Payments · {payments.length} recorded</p>
      {payments.length > 0 ? (
        <ul className="fp-payment-list">
          {payments.map((payment, index) => (
            <li key={`${payment.recorded_at ?? 'pay'}-${index}`}>
              <span>
                {formatDate(payment.payment_date ?? payment.recorded_at)}
                {payment.payment_method ? ` · ${payment.payment_method.replaceAll('_', ' ')}` : ''}
                {payment.reference ? ` · ${payment.reference}` : ''}
                {payment.recorded_by ? ` · by ${payment.recorded_by}` : ''}
              </span>
              <strong>{formatMoney(payment.amount, currency)}</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fp-muted">No payments recorded against this bill yet.</p>
      )}

      <RecordPaymentForm
        bill={data ?? bill}
        currency={currency}
        onRecorded={() => {
          reload()
          // Refresh the surrounding list so balances update without a reload.
          window.dispatchEvent(new Event('ll:refresh'))
        }}
      />
    </div>
  )
}

export function BillsPage() {
  const [page, setPage] = useState(0)
  const [paymentStatus, setPaymentStatus] = useState('')
  const [unpaidOnly, setUnpaidOnly] = useState(false)
  const { toast, publishNotifications } = useFeature()
  // This endpoint names its page cursor `offset` (not `skip`).
  const { data, error, loading, revalidating, updatedAt, reload } = useCachedQuery<Response>('/client-portal/shop/bills', {
    offset: page * PAGE_SIZE,
    limit: PAGE_SIZE,
    status: paymentStatus || undefined,
  })

  usePageShortcuts(reload, () => document.querySelector<HTMLInputElement>('#bills-search')?.focus())
  useGlobalRefresh(reload)

  const bills = useMemo(() => Array.isArray(data?.items) ? data.items : [], [data])
  const outstandingBills = useMemo(() => bills.filter(hasOutstandingBalance), [bills])
  const visibleBills = unpaidOnly ? outstandingBills : bills

  useEffect(() => {
    publishNotifications('bills', outstandingBills.length > 0 ? [{
      id: 'bills-unpaid',
      title: `${outstandingBills.length} bill${outstandingBills.length === 1 ? '' : 's'} with a balance`,
      detail: 'These bills show an outstanding amount on this page.',
      tone: 'warning' as const,
      actionLabel: 'Show outstanding on this page',
      onAction: () => setUnpaidOnly(true),
    }] : [])
  }, [outstandingBills.length, publishNotifications])

  const columns: TableColumn<ShopBill>[] = [
    {
      key: 'bill',
      header: 'Bill',
      render: (bill) => <strong><TooltipText value={bill.bill_number ?? bill.id} max={24} /></strong>,
      exportValue: (bill) => bill.bill_number ?? bill.id,
      sortable: true,
    },
    {
      key: 'raised',
      header: 'Raised',
      render: (bill) => formatDate(bill.created_at),
      exportValue: (bill) => bill.created_at ?? '',
      sortable: true,
    },
    {
      key: 'total',
      header: 'Total',
      render: (bill) => formatMoney(bill.grand_total, bill.currency),
      exportValue: (bill) => bill.grand_total,
      sortable: true,
      align: 'right',
    },
    {
      key: 'paid',
      header: 'Paid',
      render: (bill) => formatMoney(bill.paid_amount, bill.currency),
      exportValue: (bill) => bill.paid_amount,
      sortable: true,
      align: 'right',
    },
    {
      key: 'balance',
      header: 'Balance',
      render: (bill) => formatMoney(bill.balance, bill.currency),
      exportValue: (bill) => bill.balance,
      sortable: true,
      align: 'right',
    },
    {
      key: 'payment_status',
      header: 'Status',
      render: (bill) => <ToneChip status={bill.payment_status} />,
      exportValue: (bill) => bill.payment_status,
      sortable: true,
    },
  ]

  const sortValue = (bill: ShopBill, key: string): string | number => {
    switch (key) {
      case 'bill': return bill.bill_number ?? bill.id
      case 'raised': return bill.created_at ?? ''
      case 'total': return amount(bill.grand_total)
      case 'paid': return amount(bill.paid_amount)
      case 'balance': return amount(bill.balance)
      default: return bill.payment_status
    }
  }

  return (
    <>
      <PageHeader title="Bills" subtitle="Invoices raised by the laundry for this shop" />

      <div className="fp-page-actions">
        <LastUpdated at={updatedAt} refreshing={revalidating} />
        <button type="button" className="btn btn-secondary" onClick={reload} aria-label="Refresh bills">
          <RefreshCw aria-hidden="true" /> Refresh
        </button>
        <Link to="/orders" className="btn btn-secondary">Review orders</Link>
      </div>

      <div className="panel panel-pad mb-4 fp-filter-panel">
        <label className="block max-w-xs">
          <span className="field-label">Filter by payment status (server)</span>
          <select
            className="field-input select-input"
            value={paymentStatus}
            onChange={(event) => {
              setPaymentStatus(event.target.value)
              setPage(0)
            }}
            aria-label="Filter bills by payment status"
          >
            <option value="">All statuses</option>
            {STATUSES.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}
          </select>
        </label>
        <label className="fp-local-filter">
          <input
            type="checkbox"
            checked={unpaidOnly}
            onChange={(event) => setUnpaidOnly(event.target.checked)}
          />
          Outstanding balance only (this page)
        </label>
        <p className="panel-note">The status filter is sent to the server. Search, dates and sorting apply only to the current server page.</p>
      </div>

      <DataTable
        id="bills"
        caption="Bills for the active shop account"
        rows={visibleBills}
        columns={columns}
        idOf={(bill) => bill.id}
        searchable={[(bill) => bill.bill_number ?? '', (bill) => bill.id, (bill) => bill.payment_status]}
        statusOf={(bill) => bill.payment_status}
        statusOptions={STATUSES}
        dateOf={(bill) => bill.created_at}
        sortValue={sortValue}
        initialPageSize={25}
        loading={loading && bills.length === 0}
        error={error}
        onRetry={reload}
        emptyTitle={paymentStatus ? 'No bills with that status' : unpaidOnly ? 'No outstanding bills on this page' : 'No bills yet'}
        emptyDetail={paymentStatus ? 'Choose a different status to see more records.' : unpaidOnly ? 'Clear this local filter to see all bills on the page.' : 'Invoices raised by your provider will appear here.'}
        emptyAction={<Link to="/orders" className="btn btn-secondary">Review orders</Link>}
        renderDetail={(bill) => (
          <BillDetailContent
            bill={bill}
            onCopy={(value) => {
              void navigator.clipboard.writeText(value).then(
                () => toast(`Copied ${value} to the clipboard.`, 'success'),
                () => toast('Clipboard access was blocked. Copy is unavailable in this browser.', 'error'),
              )
            }}
          />
        )}
        detailTitle={(bill) => bill.bill_number ?? bill.id}
        onToast={toast}
        externalStatusFilter
        serverPagination={{
          page,
          pageSize: PAGE_SIZE,
          total: data?.total ?? 0,
          onPage: setPage,
          label: 'server pages of bills',
        }}
      />
    </>
  )
}
