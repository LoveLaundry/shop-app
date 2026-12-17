import { useMemo, useState } from 'react'
import { Printer, RefreshCw } from 'lucide-react'
import { formatDate, formatMoney, useCachedQuery } from '../features/feature-pack'
import { LastUpdated } from '../features/feature-pack/components'
import { PageHeader, Stat, StateBox, StatusChip, Table } from '../ui/kit'

interface StatementBill {
  id: string
  bill_number?: string | null
  created_at?: string | null
  delivery_date?: string | null
  grand_total: number
  paid_amount: number
  outstanding_amount: number
  payment_status?: string | null
  status?: string | null
}

interface StatementPayment {
  id: string
  bill_id: string
  bill_number?: string | null
  amount: number
  payment_date?: string | null
  payment_method?: string | null
  reference?: string | null
  notes?: string | null
  recorded_at?: string | null
  recorded_by?: string | null
}

interface Statement {
  client_name: string
  shop: string
  date_from: string
  date_to: string
  opening_balance: number
  billed_total: number
  paid_total: number
  closing_balance: number
  bills: StatementBill[]
  payments: StatementPayment[]
  currency: string
}

const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export function StatementPage() {
  const today = useMemo(() => new Date(), [])
  const [from, setFrom] = useState(() => iso(new Date(today.getFullYear(), today.getMonth(), 1)))
  const [to, setTo] = useState(() => iso(today))

  const params = useMemo(
    () => ({ date_from: from || undefined, date_to: to || undefined }),
    [from, to],
  )
  const { data, error, loading, revalidating, updatedAt, reload } = useCachedQuery<Statement>(
    '/client-portal/shop/statement',
    params,
  )
  // Never crash the page when the service omits a section.
  const bills = data?.bills ?? []
  const payments = data?.payments ?? []

  const setThisMonth = () => {
    setFrom(iso(new Date(today.getFullYear(), today.getMonth(), 1)))
    setTo(iso(today))
  }
  const setLastMonth = () => {
    setFrom(iso(new Date(today.getFullYear(), today.getMonth() - 1, 1)))
    setTo(iso(new Date(today.getFullYear(), today.getMonth(), 0)))
  }

  return (
    <>
      <PageHeader
        title="Statement"
        subtitle="Bills raised and receipts recorded for a period"
      />

      <div className="fp-page-actions no-print">
        <LastUpdated at={updatedAt} refreshing={revalidating} />
        <button type="button" className="btn btn-secondary" onClick={reload} aria-label="Refresh statement">
          <RefreshCw aria-hidden="true" /> Refresh
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => window.print()}
          disabled={!data}
        >
          <Printer aria-hidden="true" /> Print / Save PDF
        </button>
      </div>

      <div className="statement-filters no-print">
        <label>
          <span>From</span>
          <input
            type="date"
            className="field-input"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label>
          <span>To</span>
          <input
            type="date"
            className="field-input"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
        <div className="statement-filters__shortcuts">
          <button type="button" className="btn btn-ghost" onClick={setThisMonth}>This month</button>
          <button type="button" className="btn btn-ghost" onClick={setLastMonth}>Last month</button>
        </div>
      </div>

      <StateBox loading={loading} error={error} onRetry={reload}>
        {data ? (
          <article className="statement-doc">
            <header className="statement-doc__head">
              <div>
                <p className="statement-doc__eyebrow">Statement of account</p>
                <h2>{data.client_name || data.shop}</h2>
              </div>
              <div className="statement-doc__period">
                <span>{formatDate(data.date_from)} – {formatDate(data.date_to)}</span>
                <small>Generated {formatDate(new Date().toISOString())}</small>
              </div>
            </header>

            <div className="statement-summary">
              <Stat
                label="Opening balance"
                value={formatMoney(data.opening_balance, data.currency)}
                hint="Implied from the live balance"
              />
              <Stat
                label="Billed in period"
                value={formatMoney(data.billed_total, data.currency)}
                hint={`${bills.length} bill${bills.length === 1 ? '' : 's'}`}
              />
              <Stat
                label="Paid in period"
                value={formatMoney(data.paid_total, data.currency)}
                hint={`${payments.length} receipt${payments.length === 1 ? '' : 's'}`}
              />
              <Stat
                label="Closing balance"
                value={formatMoney(data.closing_balance, data.currency)}
                hint="Outstanding right now"
              />
            </div>

            <section className="statement-doc__section" aria-labelledby="statement-bills">
              <h3 id="statement-bills">Bills raised</h3>
              {bills.length === 0 ? (
                <p className="fp-muted">No bills were raised in this period.</p>
              ) : (
                <Table head={['Bill', 'Raised', 'Total', 'Paid', 'Outstanding', 'Status']}>
                  {bills.map((bill) => (
                    <tr key={bill.id}>
                      <td className="font-semibold">{bill.bill_number ?? bill.id.slice(-8)}</td>
                      <td>{formatDate(bill.created_at)}</td>
                      <td className="text-right tabular-nums">{formatMoney(bill.grand_total, data.currency)}</td>
                      <td className="text-right tabular-nums">{formatMoney(bill.paid_amount, data.currency)}</td>
                      <td className="text-right tabular-nums">{formatMoney(bill.outstanding_amount, data.currency)}</td>
                      <td><StatusChip status={bill.payment_status} /></td>
                    </tr>
                  ))}
                </Table>
              )}
            </section>

            <section className="statement-doc__section" aria-labelledby="statement-payments">
              <h3 id="statement-payments">Receipts recorded</h3>
              {payments.length === 0 ? (
                <p className="fp-muted">No payments were recorded in this period.</p>
              ) : (
                <Table head={['Received', 'Amount', 'Method', 'Reference', 'Bill']}>
                  {payments.map((payment) => (
                    <tr key={payment.id}>
                      <td>{formatDate(payment.payment_date)}</td>
                      <td className="font-semibold tabular-nums">{formatMoney(payment.amount, data.currency)}</td>
                      <td>{payment.payment_method?.replaceAll('_', ' ') ?? '—'}</td>
                      <td>{payment.reference ?? '—'}</td>
                      <td>{payment.bill_number ?? payment.bill_id.slice(-8)}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </section>

            <p className="statement-doc__note">
              Opening + billed − paid = closing. The closing balance is the outstanding balance of this
              account at the time the statement was generated, so late payments may not yet appear here.
            </p>
          </article>
        ) : null}
      </StateBox>
    </>
  )
}
