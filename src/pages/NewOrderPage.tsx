import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Minus,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Trash2,
} from 'lucide-react'
import {
  AutosaveIndicator,
  DraftBanner,
  Steps,
  useCachedQuery,
  useFeature,
} from '../features/feature-pack'
import {
  formatMoney,
  makeIdempotencyKey,
  normalizeError,
  pluralize,
  shopAccountScope,
  type OrderLineView,
} from '../features/feature-pack/utils'
import { useDraft, useSubmitGuard } from '../features/feature-pack/hooks'
import { quotationApi } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { Notice, PageHeader, Panel, StateBox } from '../ui/kit'

interface QuotationSpecification {
  specification: string
  unit_price: number
}

interface QuotationLineItem {
  item_name: string
  category?: string | null
  unit_price: number
  specifications?: QuotationSpecification[]
}

interface ShopQuotation {
  id: string
  quotation_title?: string | null
  status?: string | null
  line_items: QuotationLineItem[]
}

interface QuotationCatalogResponse {
  items: ShopQuotation[]
}

interface CartLine extends OrderLineView {
  specification?: string
}

interface OrderDraft {
  quotation_id: string
  lines: CartLine[]
  notes: string
}

interface CatalogProduct {
  key: string
  item_name: string
  category: string
  specification: string
  unit_price: number
}

interface SentOrder {
  id?: string
  status?: string
}

const EMPTY_DRAFT: OrderDraft = { quotation_id: '', lines: [], notes: '' }
const STEPS = ['Catalog & cart', 'Review', 'Confirm']

function isCartLine(value: unknown): value is CartLine {
  if (!value || typeof value !== 'object') return false
  const line = value as Partial<CartLine>
  return typeof line.item_name === 'string'
    && typeof line.quantity === 'string'
    && typeof line.unit === 'string'
    && (line.specification === undefined || typeof line.specification === 'string')
}

function productKey(itemName: string, specification: string): string {
  return `${itemName.trim().toLowerCase()}::${specification.trim().toLowerCase()}`
}

export function NewOrderPage() {
  const { user } = useAuth()
  const { toast, announce, confirm, queueOrder } = useFeature()
  const [searchParams] = useSearchParams()
  const scope = shopAccountScope(user)
  const draft = useDraft<OrderDraft>(`ll_shop_order_draft_${scope}`, EMPTY_DRAFT)
  const catalog = useCachedQuery<QuotationCatalogResponse>(
    '/quotations/shop/catalog',
    {},
    { client: quotationApi },
  )
  const guard = useSubmitGuard()
  const [step, setStep] = useState(0)
  const [sent, setSent] = useState<SentOrder | null>(null)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [error, setError] = useState<string | null>(null)
  const orderKey = useRef<string | null>(null)

  const lines = Array.isArray(draft.value?.lines)
    ? draft.value.lines.filter(isCartLine)
    : []
  const notes = typeof draft.value?.notes === 'string' ? draft.value.notes : ''
  const quotations = catalog.data?.items ?? []
  const savedQuoteId = draft.value?.quotation_id
  // A "Use in POS" link from the Quotations page names its quotation.
  const requestedQuoteId = searchParams.get('quotation')
  const selectedQuoteId = quotations.some((quotation) => quotation.id === savedQuoteId)
    ? savedQuoteId
    : quotations.some((quotation) => quotation.id === requestedQuoteId)
      ? requestedQuoteId || ''
      : quotations[0]?.id || ''
  const selectedQuote = quotations.find((quotation) => quotation.id === selectedQuoteId) ?? null
  const quoteMismatch = lines.length > 0 && (
    !selectedQuote || draft.value?.quotation_id !== selectedQuote.id
  )

  const products = useMemo<CatalogProduct[]>(() => {
    if (!selectedQuote) return []
    return selectedQuote.line_items.flatMap((item, index) => {
      const base = {
        item_name: item.item_name,
        category: item.category?.trim() || 'Laundry',
      }
      if (item.specifications?.length) {
        return item.specifications.map((specification, specificationIndex) => ({
          ...base,
          key: `${index}:${specificationIndex}`,
          specification: specification.specification,
          unit_price: Number(specification.unit_price) || 0,
        }))
      }
      return [{
        ...base,
        key: `${index}:base`,
        specification: '',
        unit_price: Number(item.unit_price) || 0,
      }]
    })
  }, [selectedQuote])

  const categories = useMemo(
    () => ['All', ...new Set(products.map((product) => product.category))],
    [products],
  )
  const visibleProducts = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    return products.filter((product) => {
      const matchesCategory = categoryFilter === 'All' || product.category === categoryFilter
      const matchesSearch = !needle
        || `${product.item_name} ${product.specification} ${product.category}`.toLocaleLowerCase().includes(needle)
      return matchesCategory && matchesSearch
    })
  }, [categoryFilter, products, search])

  function productForLine(line: CartLine): CatalogProduct | undefined {
    const key = productKey(line.item_name, line.specification ?? '')
    return products.find((product) => productKey(product.item_name, product.specification) === key)
  }

  const totalPieces = lines.reduce(
    (sum, line) => sum + (Number(line.quantity) > 0 ? Number(line.quantity) : 0),
    0,
  )
  const estimate = lines.reduce((sum, line) => {
    const product = productForLine(line)
    return sum + (product ? Number(line.quantity) * product.unit_price : 0)
  }, 0)
  const isValid = Boolean(selectedQuote)
    && lines.length > 0
    && !quoteMismatch
    && lines.every((line) => {
      const quantity = Number(line.quantity)
      return Boolean(productForLine(line)) && Number.isInteger(quantity) && quantity > 0
    })
  function updateLines(next: CartLine[]) {
    draft.restore()
    orderKey.current = null
    setError(null)
    draft.setValue((current) => ({
      ...current,
      quotation_id: selectedQuote?.id ?? current.quotation_id ?? '',
      lines: next,
    }))
  }

  function addProduct(product: CatalogProduct) {
    if (!selectedQuote || quoteMismatch || guard.busy) return
    const key = productKey(product.item_name, product.specification)
    const existing = lines.findIndex(
      (line) => productKey(line.item_name, line.specification ?? '') === key,
    )
    if (existing >= 0) {
      updateLines(lines.map((line, index) => index === existing
        ? { ...line, quantity: String(Number(line.quantity) + 1) }
        : line))
    } else {
      updateLines([
        ...lines,
        {
          item_name: product.item_name,
          specification: product.specification,
          quantity: '1',
          unit: 'pcs',
        },
      ])
    }
    announce(`${product.item_name}${product.specification ? `, ${product.specification}` : ''} added to cart.`)
  }

  function changeQuantity(index: number, amount: number) {
    const quantity = Number(lines[index]?.quantity) + amount
    if (quantity < 1) return
    updateLines(lines.map((line, lineIndex) => (
      lineIndex === index ? { ...line, quantity: String(quantity) } : line
    )))
  }

  async function removeLine(index: number) {
    const agreed = await confirm({
      title: 'Remove this item?',
      message: `${lines[index]?.item_name ?? 'This item'} will be removed from the cart.`,
      confirmLabel: 'Remove item',
    })
    if (agreed) updateLines(lines.filter((_, lineIndex) => lineIndex !== index))
  }

  function clearCart() {
    draft.restore()
    draft.setValue((current) => ({
      ...current,
      quotation_id: selectedQuote?.id ?? '',
      lines: [],
    }))
    setStep(0)
    setError(null)
    orderKey.current = null
  }

  async function resetForm() {
    const agreed = await confirm({
      title: 'Reset this order?',
      message: 'The cart and notes will be cleared. A saved draft on this device will be discarded.',
      confirmLabel: 'Reset order',
    })
    if (!agreed) return
    draft.discard()
    setStep(0)
    setError(null)
    orderKey.current = null
    toast('Order form reset.', 'info')
  }

  function updateNotes(value: string) {
    draft.restore()
    orderKey.current = null
    setError(null)
    draft.setValue((current) => ({ ...current, notes: value }))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)

    if (step === 0) {
      if (!isValid) {
        announce('Add quotation items to the cart before reviewing.')
        return
      }
      setStep(1)
      announce('Review the quotation estimate and order details.')
      return
    }
    if (step !== 1 || !selectedQuote || !isValid) return

    orderKey.current ??= makeIdempotencyKey()
    const key = orderKey.current
    const items = lines.map((line) => ({
      item_name: line.item_name.trim(),
      specification: line.specification?.trim() || null,
      quantity: Number(line.quantity),
      unit: line.unit.trim() || 'pcs',
    }))

    try {
      const result = await guard.run(key, async () => {
        announce('Waiting for the server to confirm this order.')
        const response = await queueOrder(
          {
            quotation_id: selectedQuote.id,
            items,
            notes: notes.trim() || null,
          },
          `${pluralize(items.length, 'line')} · ${items.length} item types`,
          key,
        )
        if (!response.ok) throw new Error(response.error ?? 'The order was not confirmed.')
        draft.discard()
        orderKey.current = null
        setSent({ id: response.id, status: response.status })
        setStep(2)
        announce('Order sent. Review the confirmation below.')
      })
      if (!result) setError('This order is already being sent. Wait for the confirmation before trying again.')
    } catch (caught) {
      setError(normalizeError(caught))
      guard.reset()
      announce('The server did not confirm the order. Retrying reuses the same key and cannot create a duplicate.')
    }
  }

  const quoteEmpty = Boolean(catalog.data && quotations.length === 0)

  return (
    <>
      <PageHeader
        title="Point of sale"
        subtitle="Build a laundry order from your shop’s quotation. The laundry confirms the final received quantities."
      />

      <Steps steps={STEPS} active={step} />

      <div className="fp-page-actions">
        <AutosaveIndicator status={draft.saveStatus} />
        <button type="button" className="btn btn-ghost" onClick={() => void resetForm()}>Reset order</button>
      </div>

      {draft.hasDraft ? <DraftBanner onRestore={draft.restore} onDiscard={draft.discard} /> : null}

      <form onSubmit={(event) => void submit(event)} noValidate>
        {step === 0 ? (
          <div className="pos-workspace">
            <section className="panel panel-pad pos-catalog" aria-labelledby="pos-catalog-title">
              <div className="pos-section-heading">
                <div>
                  <p className="pos-eyebrow">Quotation catalog</p>
                  <h2 id="pos-catalog-title">Choose laundry items</h2>
                  <p>Prices and item options come from your laundry’s quotation.</p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  {catalog.revalidating ? <span className="fp-muted">Updating…</span> : null}
                  <button type="button" className="btn btn-ghost" onClick={catalog.reload}>
                    Refresh catalog
                  </button>
                </div>
              </div>

              {quotations.length > 0 ? (
                <label className="pos-quote-select">
                  <span className="field-label">Quotation</span>
                  <select
                    className="field-input"
                    value={selectedQuote?.id ?? ''}
                    disabled={lines.length > 0 || guard.busy}
                    onChange={(event) => {
                      setSearch('')
                      setCategoryFilter('All')
                      draft.restore()
                      orderKey.current = null
                      setError(null)
                      draft.setValue((current) => ({
                        ...current,
                        quotation_id: event.target.value,
                        lines: [],
                      }))
                    }}
                  >
                    {quotations.map((quotation) => (
                      <option key={quotation.id} value={quotation.id}>
                        {quotation.quotation_title?.trim() || `Quotation ${quotation.id.slice(-6)}`}
                      </option>
                    ))}
                  </select>
                  {lines.length > 0 ? <span className="pos-field-hint">Clear the cart to switch quotations.</span> : null}
                </label>
              ) : null}

              {quoteMismatch ? (
                <Notice tone="warning" title="Update this saved cart">
                  This cart was made from another or unavailable quotation. Clear the cart before adding items from the current catalog.
                </Notice>
              ) : null}

              <StateBox
                loading={catalog.loading}
                error={catalog.error}
                empty={quoteEmpty}
                onRetry={catalog.reload}
                emptyTitle="No quotation is available"
                emptyDetail="Ask your laundry to create or link a shop quotation before placing an order."
              >
                {selectedQuote ? (
                  products.length === 0 ? (
                    <div className="pos-no-items">
                      <ShoppingBag aria-hidden="true" />
                      <strong>This quotation has no items yet.</strong>
                      <span>Ask your laundry to add items to the quotation catalog.</span>
                    </div>
                  ) : (
                    <>
                      <div className="pos-catalog-tools">
                        <label className="pos-search">
                          <Search size={16} aria-hidden="true" />
                          <span className="sr-only">Search quotation items</span>
                          <input
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Search items or specifications"
                            aria-label="Search quotation items"
                          />
                        </label>
                        <span className="pos-item-count">{pluralize(products.length, 'item option')}</span>
                      </div>

                      {categories.length > 2 ? (
                        <div className="pos-categories" aria-label="Filter by category">
                          {categories.map((category) => (
                            <button
                              key={category}
                              type="button"
                              className={`pos-category${categoryFilter === category ? ' is-active' : ''}`}
                              aria-pressed={categoryFilter === category}
                              onClick={() => setCategoryFilter(category)}
                            >
                              {category}
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {visibleProducts.length === 0 ? (
                        <div className="pos-no-items" role="status">
                          <Search aria-hidden="true" />
                          <strong>No items match this search.</strong>
                          <span>Try another name or category.</span>
                        </div>
                      ) : (
                        <div className="pos-product-grid">
                          {visibleProducts.map((product) => {
                            const quantity = lines.find((line) => (
                              productKey(line.item_name, line.specification ?? '')
                              === productKey(product.item_name, product.specification)
                            ))?.quantity
                            return (
                              <article key={product.key} className="pos-product-card">
                                <div className="pos-product-card__top">
                                  <span className="pos-product-category">{product.category}</span>
                                  {quantity ? <span className="pos-in-cart">{quantity} in cart</span> : null}
                                </div>
                                <h3>{product.item_name}</h3>
                                {product.specification ? (
                                  <p className="pos-product-spec">{product.specification}</p>
                                ) : <p className="pos-product-spec">Standard service</p>}
                                <div className="pos-product-card__bottom">
                                  <strong>{formatMoney(product.unit_price)} <span>/ item</span></strong>
                                  <button
                                    type="button"
                                    className="btn btn-secondary pos-add-button"
                                    disabled={guard.busy || quoteMismatch}
                                    onClick={() => addProduct(product)}
                                    aria-label={`Add ${product.item_name}${product.specification ? `, ${product.specification}` : ''}`}
                                  >
                                    <Plus aria-hidden="true" />
                                    Add
                                  </button>
                                </div>
                              </article>
                            )
                          })}
                        </div>
                      )}
                    </>
                  )
                ) : null}
              </StateBox>
            </section>

            <aside className="panel panel-pad pos-cart" aria-labelledby="pos-cart-title">
              <div className="pos-cart-heading">
                <div>
                  <p className="pos-eyebrow">Current order</p>
                  <h2 id="pos-cart-title">Cart <span>{lines.length}</span></h2>
                </div>
                {lines.length > 0 ? (
                  <button type="button" className="btn btn-ghost pos-clear-button" onClick={clearCart} disabled={guard.busy}>
                    <Trash2 aria-hidden="true" />
                    Clear
                  </button>
                ) : null}
              </div>

              {lines.length === 0 ? (
                <div className="pos-cart-empty">
                  <ShoppingBag aria-hidden="true" />
                  <strong>Your cart is ready</strong>
                  <span>Add items from the quotation catalog to start an order.</span>
                </div>
              ) : (
                <div className="pos-cart-lines">
                  {lines.map((line, index) => {
                    const product = productForLine(line)
                    return (
                      <div className="pos-cart-line" key={`${line.item_name}:${line.specification ?? ''}`}>
                        <div className="pos-cart-line__main">
                          <strong>{line.item_name}</strong>
                          {line.specification ? <span>{line.specification}</span> : null}
                          {!product ? <span className="pos-unavailable">Not in the selected quotation</span> : null}
                          <small>{product ? formatMoney(product.unit_price) : '—'} / item</small>
                        </div>
                        <div className="pos-cart-line__actions">
                          <div className="pos-quantity-control" aria-label={`Quantity for ${line.item_name}`}>
                            <button
                              type="button"
                              aria-label={`Decrease ${line.item_name}`}
                              onClick={() => changeQuantity(index, -1)}
                              disabled={guard.busy || Number(line.quantity) <= 1}
                            >
                              <Minus aria-hidden="true" />
                            </button>
                            <span aria-live="polite">{line.quantity}</span>
                            <button
                              type="button"
                              aria-label={`Increase ${line.item_name}`}
                              onClick={() => changeQuantity(index, 1)}
                              disabled={guard.busy}
                            >
                              <Plus aria-hidden="true" />
                            </button>
                          </div>
                          <button
                            type="button"
                            className="pos-remove-line"
                            aria-label={`Remove ${line.item_name}`}
                            onClick={() => void removeLine(index)}
                            disabled={guard.busy}
                          >
                            <Trash2 aria-hidden="true" />
                          </button>
                        </div>
                        {product ? (
                          <strong className="pos-line-total">
                            {formatMoney(Number(line.quantity) * product.unit_price)}
                          </strong>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              )}

              <label className="pos-notes" htmlFor="order-notes">
                <span className="field-label">Notes for the laundry</span>
                <textarea
                  id="order-notes"
                  rows={3}
                  maxLength={400}
                  className="field-input"
                  value={notes}
                  onChange={(event) => updateNotes(event.target.value)}
                  placeholder="Collection time or anything the driver should know"
                />
              </label>

              <div className="pos-estimate">
                <div><span>Pieces</span><strong>{totalPieces}</strong></div>
                <div className="pos-estimate-total"><span>Quotation estimate</span><strong>{formatMoney(estimate)}</strong></div>
                <p>Estimate only. Final billing is based on the quantities the laundry receives and confirms.</p>
              </div>

              <button type="submit" className="btn btn-primary pos-review-button" disabled={!isValid || guard.busy}>
                <ArrowRight aria-hidden="true" />
                Review order
              </button>
            </aside>
          </div>
        ) : null}

        {step === 1 ? (
          <Panel className="pos-review-panel">
            <div className="pos-review-heading">
              <div>
                <p className="pos-eyebrow">Final check</p>
                <h2>Review your laundry order</h2>
                <p>{selectedQuote?.quotation_title?.trim() || 'Selected quotation'} · {pluralize(lines.length, 'line')} · {pluralize(totalPieces, 'piece')}</p>
              </div>
              <button type="button" className="btn btn-secondary" onClick={() => setStep(0)} disabled={guard.busy}>
                <ArrowLeft aria-hidden="true" />
                Edit cart
              </button>
            </div>
            <div className="data-table-wrap mt-3">
              <table className="data-table">
                <caption className="sr-only">Quotation items for review</caption>
                <thead>
                  <tr><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Rate</th><th scope="col">Estimate</th></tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => {
                    const product = productForLine(line)
                    return (
                      <tr key={`${line.item_name}:${line.specification ?? ''}:${index}`}>
                        <td>{line.item_name}{line.specification ? ` · ${line.specification}` : ''}</td>
                        <td className="tabular-nums">{line.quantity} {line.unit || 'pcs'}</td>
                        <td>{product ? formatMoney(product.unit_price) : '—'}</td>
                        <td>{product ? formatMoney(Number(line.quantity) * product.unit_price) : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="pos-review-total">
              <span>Estimated total <small>Not a final bill</small></span>
              <strong>{formatMoney(estimate)}</strong>
            </div>
            {notes.trim() ? <p className="fp-detail-notes">Notes: {notes.trim()}</p> : null}
            <Notice tone="info" title="The laundry confirms receipt">
              This request starts as a draft. The laundry counts the items on arrival and confirms the quantities before final billing.
            </Notice>
            {error ? (
              <div className="mt-4">
                <Notice tone="danger" title="Order not confirmed">
                  {normalizeError(error)} The order remains saved on this device; retrying reuses the same request key.
                </Notice>
              </div>
            ) : null}
            <div className="pos-review-actions">
              <button type="submit" className="btn btn-primary" disabled={guard.busy || !isValid}>
                <Send aria-hidden="true" />
                {guard.busy ? 'Waiting for confirmation…' : 'Send laundry order'}
              </button>
              <span className="fp-autosave"><ArrowRight aria-hidden="true" /> Uses the selected quotation; no client-entered prices are sent.</span>
            </div>
          </Panel>
        ) : null}

        {step === 2 && sent ? (
          <Panel>
            <div className="fp-order-confirm" role="status">
              <CheckCircle2 className="fp-order-confirm__icon" aria-hidden="true" />
              <h2 className="fp-order-confirm__title">Order sent</h2>
              <p>
                {sent.id ? <>Order ID: <strong>{sent.id}</strong>. </> : null}
                {sent.status ? <>Status: <strong>{sent.status.replaceAll('_', ' ')}</strong>. </> : null}
                The laundry counts the pieces on arrival; confirmed quantities appear on the Orders screen.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link to="/orders" className="btn btn-primary"><ArrowRight aria-hidden="true" /> View orders</Link>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setSent(null)
                    setStep(0)
                  }}
                >
                  <Plus aria-hidden="true" /> New order
                </button>
              </div>
            </div>
          </Panel>
        ) : null}
      </form>
    </>
  )
}
