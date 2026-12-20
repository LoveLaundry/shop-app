import { useNavigate } from 'react-router-dom'
import { RefreshCw, ShoppingCart, Tags } from 'lucide-react'
import { useCachedQuery } from '../features/feature-pack'
import { formatMoney, pluralize } from '../features/feature-pack/utils'
import { useGlobalRefresh, usePageShortcuts } from '../features/feature-pack/hooks'
import { quotationApi } from '../api/client'
import { PageHeader, Panel, StateBox } from '../ui/kit'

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

/**
 * The price lists the laundry has connected to this shop. The catalog is the
 * same endpoint the POS reads, so a quotation linked on the platform side
 * appears here and can be carried straight into an order.
 */
export function QuotationsPage() {
  const navigate = useNavigate()
  const catalog = useCachedQuery<QuotationCatalogResponse>(
    '/quotations/shop/catalog',
    {},
    { client: quotationApi },
  )
  const quotations = catalog.data?.items ?? []

  usePageShortcuts(catalog.reload, () => undefined)
  useGlobalRefresh(catalog.reload)

  return (
    <>
      <PageHeader
        title="Quotations"
        subtitle="The price lists your laundry has connected to this shop."
      />

      <div className="fp-page-actions">
        <span className="fp-muted">
          {catalog.updatedAt
            ? `Updated ${new Date(catalog.updatedAt).toLocaleTimeString()}`
            : 'Not loaded yet'}
        </span>
        <button type="button" className="btn btn-secondary" onClick={catalog.reload}>
          <RefreshCw aria-hidden="true" /> Refresh
        </button>
      </div>

      <StateBox
        loading={catalog.loading}
        error={catalog.error}
        empty={Boolean(catalog.data && quotations.length === 0)}
        onRetry={catalog.reload}
        emptyTitle="No quotation is linked to this shop"
        emptyDetail="Ask your laundry to connect a price list to this shop; it will appear here and in the POS."
      >
        <div className="grid gap-3">
          {quotations.map((quotation) => {
            const itemCount = quotation.line_items.length
            return (
              <Panel key={quotation.id}>
                <div className="fp-detail-grid">
                  <div>
                    <p className="pos-eyebrow">
                      <Tags size={13} aria-hidden="true" /> Quotation
                    </p>
                    <h2 className="fp-detail-subtitle" style={{ margin: 0 }}>
                      {quotation.quotation_title?.trim() || `Quotation ${quotation.id.slice(-6)}`}
                    </h2>
                    <p className="fp-muted" style={{ margin: '0.25rem 0 0' }}>
                      {pluralize(itemCount, 'item')}
                      {quotation.status ? ` · ${quotation.status}` : ''}
                    </p>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => navigate(`/orders/new?quotation=${encodeURIComponent(quotation.id)}`)}
                    >
                      <ShoppingCart aria-hidden="true" /> Use in POS
                    </button>
                  </div>
                </div>

                {itemCount > 0 ? (
                  <ul className="fp-payment-list" style={{ marginTop: '0.75rem' }}>
                    {quotation.line_items.map((item, index) => (
                      <li key={`${item.item_name}-${index}`}>
                        <span>
                          {item.item_name}
                          {item.specifications?.length
                            ? ` · ${item.specifications.map((spec) => spec.specification).join(' / ')}`
                            : ''}
                        </span>
                        <span>{formatMoney(Number(item.unit_price) || 0)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="fp-muted" style={{ marginTop: '0.75rem' }}>
                    This quotation has no items yet.
                  </p>
                )}
              </Panel>
            )
          })}
        </div>
      </StateBox>
    </>
  )
}
