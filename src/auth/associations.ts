import { authApi } from '../api/client'
import { expiresAtFromToken, type SessionDraft, type SessionUser } from '../session'
import { isShopRole, normalizeAssociations, normalizeRole, type AssociationView } from '../features/feature-pack/utils'

/**
 * One laundry this login is registered with.
 *
 * `status` is per association, not per person: the same login can be active at
 * one laundry and suspended at another. The API may omit status or role, so
 * both stay null until the server supplies them.
 */
export type Association = AssociationView

interface LaundriesResponse {
  current: string
  client_type: string
  count: number
  items: unknown[]
}

export async function loadAssociations(): Promise<Association[]> {
  const { data } = await authApi.get<LaundriesResponse>('/client/auth/laundries')
  // 409 candidates and the laundries endpoint both go through the same
  // normaliser; neither guesses a status or role the API did not send.
  return normalizeAssociations(data?.items)
}

/**
 * Exchange the current session for one scoped to another laundry.
 *
 * The server returns a **new** token rather than widening the old one, so the
 * previous laundry stops being readable the moment the session is replaced.
 */
export async function switchLaundry(laundryId: string): Promise<SessionDraft> {
  const { data } = await authApi.post('/client/auth/switch', { laundry_id: laundryId })
  const client = (data?.client ?? {}) as Record<string, unknown>
  const rawRole = String(client.role_id ?? '')
  if (!isShopRole(rawRole)) {
    throw new Error('That laundry did not return a shop-scoped role for this account.')
  }
  const user: SessionUser = {
    name: String(client.user_name ?? ''),
    role: normalizeRole(rawRole),
    laundry: client.laundry_id ? String(client.laundry_id) : undefined,
    clientName: client.client_name ? String(client.client_name) : undefined,
  }
  if (!user.clientName) {
    throw new Error('That laundry did not return a customer record.')
  }
  // The rotated JWT is in the httpOnly cookie; only its expiry is kept.
  return { user, expiresAt: expiresAtFromToken(String(data.access_token ?? '')) }
}
