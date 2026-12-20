import { clearSession } from '../session'
import { createApiClient, errorStatus, normalizeError } from '../ll_web'
import { apiBaseUrl } from './baseUrl'

export { errorStatus }

function onUnauthorized() {
  clearSession()
  // The shell listens for this and drops session-scoped caches and UI
  // state at the same moment the token disappears.
  window.dispatchEvent(new CustomEvent('ll:session-expired'))
  if (!window.location.pathname.startsWith('/login')) {
    window.location.assign('/login')
  }
}

const shared = {
  // Always null: the credential is the httpOnly cookie, sent via
  // withCredentials. No Bearer header is attached to requests.
  getToken: () => null,
  onUnauthorized,
  withCredentials: true,
  config: { timeout: 15000 },
} as const

/** Shop client sign-in and session status. */
export const authApi = createApiClient(
  // Same origin in production: nginx proxies /api/user to user-service.
  apiBaseUrl('/api/user', import.meta.env.VITE_USER_API_URL, import.meta.env.PROD),
  { ...shared, config: { timeout: 10000 } },
)

/** Operational data (account summary, bills and orders). */
export const dataApi = createApiClient(
  // Same origin in production: nginx proxies /api/bills to bill_service.
  apiBaseUrl('/api/bills', import.meta.env.VITE_BILL_API_URL, import.meta.env.PROD),
  { ...shared, idempotency: true },
)

/** Quotation-service calls (price lists). The shop POS catalog is read
 * through this client (`/quotations/shop/catalog`). */
export const quotationApi = createApiClient(
  // Same origin in production: nginx proxies /api/quotations to
  // quotation-service. Cross-origin calls cannot carry the SameSite=Lax
  // session cookie, which is why this follows the same rule as the others.
  apiBaseUrl('/api/quotations', import.meta.env.VITE_QUOTATION_API_URL, import.meta.env.PROD),
  shared,
)

export function errorMessage(error: unknown): string {
  return normalizeError(error)
}
