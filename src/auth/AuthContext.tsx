import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import axios from 'axios'
import { authApi } from '../api/client'
import { appConfig } from '../config/app'
import {
  clearSession,
  expiresAtFromToken,
  isSessionExpired,
  readLastSignIn,
  readSession,
  recordSignIn,
  writeSession,
  type LastSignIn,
  type Session,
  type SessionUser,
} from '../session'
import { clearFeatureCache } from '../features/feature-pack/hooks'
import { isShopRole, normalizeAssociations, normalizeRole } from '../features/feature-pack/utils'
import { loadAssociations, switchLaundry as switchLaundryRequest, type Association } from './associations'

interface SignInInput {
  username: string
  password: string
  /** Required only when the same login exists in more than one laundry. */
  laundryId?: string
}

/** Raised when a login belongs to several laundries and one must be chosen. */
export class LaundryChoiceRequired extends Error {
  laundries: Association[]
  constructor(laundries: Association[]) {
    super('This login is registered with more than one laundry.')
    this.name = 'LaundryChoiceRequired'
    this.laundries = laundries
  }
}

interface AuthValue {
  session: Session | null
  user: SessionUser | null
  isAuthenticated: boolean
  laundries: Association[]
  lastSignIn: LastSignIn | null
  currentLaundry: string | undefined
  signIn: (input: SignInInput) => Promise<void>
  switchLaundry: (laundryId: string) => Promise<void>
  signOut: () => void
}

const AuthContext = createContext<AuthValue | null>(null)

/**
 * 55 — Only shop-scoped entity roles are accepted. Generic ADMIN / MANAGER /
 * STAFF roles belong to other portals and must never drive labels or access
 * here; missing roles fall back to the least-privileged shop display role.
 */
function shopRole(raw: unknown): 'SHOP_ADMIN' | 'SHOP_STAFF' {
  const role = String(raw ?? '').toUpperCase()
  if (!isShopRole(role)) {
    throw new Error('This account does not have a shop-scoped role. Ask your administrator for shop credentials.')
  }
  return normalizeRole(role)
}

/** Shape a staff `/auth/login` response (kept for parity with the shared API). */
function staffUser(user: Record<string, unknown>): SessionUser {
  return {
    name: String(user.user_name ?? user.auth_id ?? 'Staff'),
    role: shopRole(user.role_id ?? user.role),
    laundry: user.laundry_id ? String(user.laundry_id) : undefined,
  }
}

/** Shape a client `/client/auth/login` response. */
function clientUser(client: Record<string, unknown>): SessionUser {
  return {
    name: String(client.user_name ?? client.auth_id ?? 'Client'),
    role: shopRole(client.role_id),
    laundry: client.laundry_id ? String(client.laundry_id) : undefined,
    clientName: client.client_name ? String(client.client_name) : undefined,
  }
}

/** Pull the laundry choices out of a 409 from the login endpoint. */
function laundryChoicesFrom(error: unknown): Association[] | null {
  if (!axios.isAxiosError(error)) return null
  if (error.response?.status !== 409) return null
  const detail = (error.response.data as { detail?: unknown } | undefined)?.detail
  if (!detail || typeof detail !== 'object') return null
  const payload = detail as { code?: string; laundries?: unknown }
  if (payload.code !== 'laundry_required' || !Array.isArray(payload.laundries)) return null
  // The multi-laundry 409 only identifies candidates. Missing status or role
  // stays missing in the UI; the server decides membership when one is chosen.
  return normalizeAssociations(payload.laundries)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => {
    const stored = readSession()
    if (stored && isSessionExpired(stored)) {
      clearSession()
      clearFeatureCache()
      return null
    }
    return stored
  })
  const [laundries, setLaundries] = useState<Association[]>([])
  const [lastSignIn, setLastSignIn] = useState<LastSignIn | null>(() => readLastSignIn())

  const signOut = useCallback(() => {
    // Best-effort: ask the API to clear the httpOnly session cookie too.
    // Local state is cleared regardless of the outcome.
    const path = appConfig.authKind === 'client' ? '/client/auth/logout' : '/auth/logout'
    void authApi.post(path).catch(() => undefined)
    clearSession()
    setSession(null)
    setLaundries([])
  }, [])

  const signIn = useCallback(async ({ username, password, laundryId }: SignInInput) => {
    const isClient = appConfig.authKind === 'client'
    const body = isClient
      ? {
          auth_id: username.trim(),
          password,
          // The server receives the account side explicitly; it is never
          // inferred from the username or from another portal's request.
          client_type: appConfig.clientType,
          ...(laundryId ? { laundry_id: laundryId } : {}),
        }
      : { username: username.trim(), password }

    let data: Record<string, unknown>
    try {
      const response = await authApi.post(appConfig.loginPath, body)
      data = response.data as Record<string, unknown>
    } catch (caught) {
      const choices = laundryChoicesFrom(caught)
      if (choices) throw new LaundryChoiceRequired(choices)
      throw caught
    }

    const user = isClient
      ? clientUser(data.client as Record<string, unknown>)
      : staffUser(data.user as Record<string, unknown>)

    // A client session must never be stored without knowing which account it
    // is: every query is filtered by that name, so an empty one would silently
    // return nothing (or, worse, be trusted as a wildcard by a future endpoint).
    if (isClient && !user.clientName) {
      throw new Error('This account is not linked to a customer record. Contact your provider.')
    }

    // The JWT itself is never stored — it lives in the httpOnly cookie the
    // login response just set. Only its expiry is kept for the UI countdown.
    const next = { user, expiresAt: expiresAtFromToken(String(data.access_token ?? '')) }
    setSession(writeSession(next))
    recordSignIn(username.trim(), user.clientName)
    setLastSignIn(readLastSignIn())
  }, [])

  const switchLaundry = useCallback(async (laundryId: string) => {
    const next = await switchLaundryRequest(laundryId)
    // 56, 57, 90 — replace the session, forget the previous tenant's cached
    // responses and remember the choice for the next sign-in.
    clearFeatureCache()
    setSession(writeSession(next))
    localStorage.setItem('ll_shop_last_laundry', JSON.stringify(laundryId))
  }, [])

  // Which laundries this login can reach. Only clients can be associated with
  // more than one, so staff sessions skip the call entirely.
  useEffect(() => {
    if (!session || appConfig.authKind !== 'client') {
      setLaundries([])
      return
    }
    let cancelled = false
    loadAssociations()
      .then((items) => {
        if (!cancelled) setLaundries(items)
      })
      .catch(() => {
        if (!cancelled) setLaundries([])
      })
    return () => {
      cancelled = true
    }
  }, [session?.sid])

  // Confirm the stored session is still valid server-side. A 401 clears it via
  // the interceptor; a 403 (suspended account) must also end the session.
  useEffect(() => {
    if (!session) return
    let cancelled = false
    authApi
      .get(appConfig.statusPath)
      .catch((error: unknown) => {
        const status = (error as { response?: { status?: number } })?.response?.status
        if (!cancelled && (status === 401 || status === 403)) {
          clearFeatureCache()
          signOut()
        }
      })
    return () => {
      cancelled = true
    }
    // Run once per login, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.sid])

  const value = useMemo<AuthValue>(
    () => ({
      session,
      user: session?.user ?? null,
      isAuthenticated: Boolean(session),
      laundries,
      lastSignIn,
      currentLaundry: session?.user?.laundry,
      signIn,
      switchLaundry,
      signOut,
    }),
    [session, laundries, lastSignIn, signIn, switchLaundry, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
