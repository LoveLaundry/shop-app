import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  CircleAlert,
  Info,
  LayoutDashboard,
  ListChecks,
  Moon,
  Package,
  ReceiptText,
  RefreshCw,
  Sun,
  WifiOff,
} from 'lucide-react'
import { dataApi } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { appConfig } from '../../config/app'
import { useAppearance } from '../../ll-theme'
import {
  CommandPalette,
  ConfirmDialog,
  DisplayPreferencesDialog,
  FeatureErrorBoundary,
  NotificationDialog,
  ProgressBar,
  ShortcutHelpDialog,
  SkipLink,
  Toasts,
  type CommandAction,
  type DisplayPreferences,
  type FeatureNotification,
  type ToastItem,
} from './components'
import {
  clearFeatureCache,
  useDocumentTitle,
  useLocalStorageState,
  useOnlineStatus,
  useReducedMotion,
  useSessionCountdown,
} from './hooks'
import {
  extractOrderResult,
  makeIdempotencyKey,
  normalizeError,
  pluralize,
} from './utils'

export type { FeatureNotification } from './components'

export interface PendingOrder {
  id: string
  label: string
  createdAt: number
  status: 'sending' | 'failed'
  payload: Record<string, unknown>
  /** Which signed-in account owns this unsent order; never cross tenants. */
  scope: string
  error?: string
}

export interface OrderResult {
  ok: boolean
  id?: string
  status?: string
  error?: string
}

interface ConfirmRequest {
  title: string
  message: string
  confirmLabel?: string
  tone?: 'danger' | 'neutral'
}

interface ConfirmState extends ConfirmRequest {
  resolve: (value: boolean) => void
}

interface FeatureContextValue {
  toast: (message: string, tone?: ToastItem['tone'], actionLabel?: string, onAction?: () => void) => void
  confirm: (request: ConfirmRequest) => Promise<boolean>
  announce: (message: string) => void
  publishNotifications: (key: string, items: FeatureNotification[]) => void
  notifications: FeatureNotification[]
  pendingOrders: PendingOrder[]
  queueOrder: (payload: Record<string, unknown>, label: string, idempotencyKey?: string) => Promise<OrderResult>
  retryOrder: (id: string) => Promise<OrderResult>
  safeSignOut: () => void
  online: boolean
  reducedMotion: boolean
  display: DisplayPreferences
  setDisplayPreference: (key: keyof DisplayPreferences, value: boolean) => void
  openCommand: () => void
  openNotifications: () => void
  openDisplay: () => void
  openShortcuts: () => void
  refreshPage: () => void
}

const FeatureContext = createContext<FeatureContextValue | null>(null)

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Account',
  '/bills': 'Bills',
  '/orders': 'Orders',
  '/orders/new': 'New order',
  '/features': 'Feature guide',
  '/about': 'About this portal',
  '/login': 'Sign in',
  '/register': 'Registration',
}

const PENDING_KEY = 'll_shop_pending_orders_v1'

/** 401 responses broadcast this so scoped caches can follow the token out. */
export const SESSION_EXPIRED_EVENT = 'll:session-expired'

function routeTitle(pathname: string): string {
  if (ROUTE_TITLES[pathname]) return ROUTE_TITLES[pathname]
  if (pathname.startsWith('/orders/')) return 'Order details'
  return appConfig.title
}

const NOT_SENT: OrderResult = { ok: false, error: 'The server did not confirm this order.' }

function readPending(raw: string | null): PendingOrder[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is PendingOrder => {
      if (!item || typeof item !== 'object') return false
      const row = item as Partial<PendingOrder>
      return typeof row.id === 'string' && typeof row.label === 'string'
        && typeof row.scope === 'string' && typeof row.payload === 'object'
        && row.payload !== null && (row.status === 'sending' || row.status === 'failed')
    })
  } catch {
    return []
  }
}

/**
 * Owns the cross-cutting UI state: toasts, dialogs, durable order queue,
 * notifications, display preferences and accessibility announcements.
 */
export function FeatureProvider({ children }: { children: ReactNode }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { session, signOut } = useAuth()
  const { toggleAppearance } = useAppearance()
  const online = useOnlineStatus()
  const systemReducedMotion = useReducedMotion()
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [announcement, setAnnouncement] = useState<{ id: number; message: string } | null>(null)
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [notifications, setNotifications] = useState<Record<string, FeatureNotification[]>>({})
  // A reload interrupts an in-flight POST; treat it as unsent and retryable.
  const [pendingOrders, setPendingOrders] = useState<PendingOrder[]>(() => {
    try {
      return readPending(localStorage.getItem(PENDING_KEY)).map((order) =>
        order.status === 'sending' ? { ...order, status: 'failed' as const } : order,
      )
    } catch {
      return []
    }
  })
  const [highContrast, setHighContrast] = useLocalStorageState('ll_shop_high_contrast', false)
  const [largeText, setLargeText] = useLocalStorageState('ll_shop_large_text', false)
  const [motionOverride, setMotionOverride] = useLocalStorageState<boolean | null>('ll_shop_reduced_motion', null)
  const [dismissedExpiry, setDismissedExpiry] = useState<string | null>(null)
  const [commandOpen, setCommandOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [displayOpen, setDisplayOpen] = useState(false)
  const timers = useRef<number[]>([])
  const autoRetried = useRef<Set<string>>(new Set())

  const scope = session?.user?.laundry ?? session?.user?.clientName ?? 'account'
  const reducedMotion = motionOverride ?? systemReducedMotion
  const display: DisplayPreferences = { highContrast, largeText, reducedMotion }
  const visiblePending = useMemo(
    () => pendingOrders.filter((order) => order.scope === scope),
    [pendingOrders, scope],
  )

  useDocumentTitle(routeTitle(location.pathname))

  useEffect(() => {
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify(pendingOrders))
    } catch {
      // Storage can be disabled; the queue still works for this session.
    }
  }, [pendingOrders])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.contrast = highContrast ? 'high' : 'normal'
    root.dataset.textSize = largeText ? 'large' : 'normal'
    root.dataset.motion = reducedMotion ? 'reduced' : 'full'
  }, [highContrast, largeText, reducedMotion])

  const setDisplayPreference = useCallback((key: keyof DisplayPreferences, value: boolean) => {
    if (key === 'highContrast') setHighContrast(value)
    else if (key === 'largeText') setLargeText(value)
    else setMotionOverride(value)
  }, [setHighContrast, setLargeText, setMotionOverride])

  const toast = useCallback((message: string, tone: ToastItem['tone'] = 'info', actionLabel?: string, onAction?: () => void) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setToasts((current) => [...current.slice(-3), { id, message, tone, actionLabel, onAction }])
    const timer = window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id))
    }, tone === 'error' ? 8000 : 5000)
    timers.current.push(timer)
  }, [])

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [])

  const announce = useCallback((message: string) => {
    setAnnouncement({ id: Date.now() + Math.random(), message })
  }, [])

  useEffect(() => {
    if (!announcement) return
    const timer = window.setTimeout(() => setAnnouncement(null), 6000)
    return () => window.clearTimeout(timer)
  }, [announcement])

  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), [])

  const confirm = useCallback((request: ConfirmRequest) =>
    new Promise<boolean>((resolve) => {
      setConfirmState({ ...request, resolve })
    }), [])

  const closeConfirm = useCallback((value: boolean) => {
    setConfirmState((current) => {
      current?.resolve(value)
      return null
    })
  }, [])

  const publishNotifications = useCallback((key: string, items: FeatureNotification[]) => {
    setNotifications((current) => {
      const existing = current[key]
      if (existing && JSON.stringify(existing.map((item) => [item.id, item.title, item.detail])) === JSON.stringify(items.map((item) => [item.id, item.title, item.detail]))) {
        return current
      }
      return { ...current, [key]: items }
    })
  }, [])

  const allNotifications = useMemo(() => Object.values(notifications).flat(), [notifications])

  const sendPending = useCallback(async (order: PendingOrder): Promise<OrderResult> => {
    setPendingOrders((current) => current.map((item) => (item.id === order.id ? { ...item, status: 'sending', error: undefined } : item)))
    try {
      const response = await dataApi.post('/client-portal/shop/orders', order.payload, {
        headers: { 'Idempotency-Key': order.id },
      })
      const result = extractOrderResult(response.data)
      setPendingOrders((current) => current.filter((item) => item.id !== order.id))
      const label = result.id ? `Order ${result.id} confirmed by the server.` : 'Order confirmed by the server.'
      toast(label, 'success')
      announce(label)
      return { ok: true, ...result }
    } catch (caught) {
      const message = normalizeError(caught)
      setPendingOrders((current) => current.map((item) => (
        item.id === order.id ? { ...item, status: 'failed', error: message } : item
      )))
      toast(message, 'error', 'Retry', () => void sendPending(order))
      return { ...NOT_SENT, error: message }
    }
  }, [announce, toast])

  const queueOrder = useCallback((payload: Record<string, unknown>, label: string, idempotencyKey?: string) => {
    const id = idempotencyKey ?? makeIdempotencyKey()
    const order: PendingOrder = { id, label, createdAt: Date.now(), status: 'sending', payload, scope }
    setPendingOrders((current) => [...current, order])
    announce(`${label} saved locally while the server confirms it.`)
    return sendPending(order)
  }, [announce, scope, sendPending])

  const retryOrder = useCallback((id: string) => {
    const order = pendingOrders.find((item) => item.id === id && item.scope === scope)
    return order ? sendPending(order) : Promise.resolve(NOT_SENT)
  }, [pendingOrders, scope, sendPending])

  // A new token means a new sign-in: give saved orders another retry chance.
  useEffect(() => {
    autoRetried.current.clear()
  }, [session?.token])

  // Once per page load / sign-in, retry unsent orders that survived a reload.
  useEffect(() => {
    if (!session || !online) return
    for (const order of pendingOrders) {
      if (order.scope !== scope || order.status !== 'failed' || autoRetried.current.has(order.id)) continue
      autoRetried.current.add(order.id)
      void sendPending(order)
    }
  }, [session, online, pendingOrders, scope, sendPending])

  const safeSignOut = useCallback(() => {
    void confirm({
      title: 'Sign out of this account?',
      message: 'Cached account data and the active session will be cleared. Orders awaiting server confirmation stay on this device and are retried after you sign in again.',
      confirmLabel: 'Sign out',
    }).then((agreed) => {
      if (!agreed) return
      clearFeatureCache()
      setNotifications({})
      signOut()
      navigate('/login', { replace: true })
      toast('Signed out safely.', 'info')
    })
  }, [confirm, navigate, signOut, toast])

  /* 58 — A 401 in the HTTP layer clears the token; this clears the UI too.
     The durable queue is deliberately kept: idempotency keys make a retry safe. */
  useEffect(() => {
    const handler = () => {
      clearFeatureCache()
      setNotifications({})
      signOut()
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, handler)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handler)
  }, [signOut])

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = Boolean(target?.matches('input, textarea, select, [contenteditable="true"]'))
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommandOpen(true)
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey && !typing && event.key === '?') {
        event.preventDefault()
        setHelpOpen(true)
      }
    }
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [])

  const refreshPage = useCallback(() => {
    window.dispatchEvent(new CustomEvent('ll:refresh'))
    announce('Refreshing page data.')
  }, [announce])

  const commandActions = useMemo<CommandAction[]>(() => {
    const icons = {
      '/': LayoutDashboard,
      '/orders': Package,
      '/bills': ReceiptText,
      '/features': ListChecks,
      '/about': Info,
    } as const
    const navigations: CommandAction[] = [
      ...appConfig.nav.map((item) => ({
        id: `go-${item.path}`,
        label: `Go to ${item.label}`,
        hint: item.blurb,
        icon: icons[item.path as keyof typeof icons],
        onSelect: () => void navigate(item.path),
      })),
      { id: 'go-features', label: 'Go to Feature guide', hint: 'Browse implemented frontend behaviours', icon: ListChecks, onSelect: () => void navigate('/features') },
      { id: 'go-about', label: 'Go to About this portal', hint: 'Portal and account details', icon: Info, onSelect: () => void navigate('/about') },
    ]
    return [
      ...navigations,
      { id: 'notifications', label: 'Open notifications', hint: `${pluralize(allNotifications.length, 'item')}`, onSelect: () => setNotificationsOpen(true) },
      { id: 'display', label: 'Display preferences', hint: 'Contrast, text size, motion', onSelect: () => setDisplayOpen(true) },
      { id: 'shortcuts', label: 'Keyboard shortcuts', hint: 'Question mark', onSelect: () => setHelpOpen(true) },
      { id: 'theme', label: 'Switch light / dark theme', hint: 'Current theme picker', icon: reducedMotion ? Moon : Sun, onSelect: () => toggleAppearance() },
      { id: 'refresh', label: 'Refresh page data', hint: 'R', icon: RefreshCw, onSelect: refreshPage },
      { id: 'contrast', label: `${highContrast ? 'Turn off' : 'Turn on'} high contrast`, onSelect: () => setDisplayPreference('highContrast', !highContrast) },
      { id: 'text', label: `${largeText ? 'Turn off' : 'Turn on'} large text`, onSelect: () => setDisplayPreference('largeText', !largeText) },
      { id: 'motion', label: `${reducedMotion ? 'Turn off' : 'Turn on'} reduced motion`, onSelect: () => setDisplayPreference('reducedMotion', !reducedMotion) },
    ]
  }, [allNotifications.length, highContrast, largeText, navigate, reducedMotion, refreshPage, setDisplayPreference, toggleAppearance])

  const { remaining, expiring } = useSessionCountdown(session?.token)
  const expiryKey = session?.token ?? null
  const showExpiry = expiring && dismissedExpiry !== expiryKey && Boolean(session)

  const value = useMemo<FeatureContextValue>(() => ({
    toast,
    confirm,
    announce,
    publishNotifications,
    notifications: allNotifications,
    pendingOrders: visiblePending,
    queueOrder,
    retryOrder,
    safeSignOut,
    online,
    reducedMotion,
    display,
    setDisplayPreference,
    openCommand: () => setCommandOpen(true),
    openNotifications: () => setNotificationsOpen(true),
    openDisplay: () => setDisplayOpen(true),
    openShortcuts: () => setHelpOpen(true),
    refreshPage,
  }), [announce, confirm, online, visiblePending, publishNotifications, queueOrder, retryOrder, safeSignOut, toast, allNotifications, reducedMotion, display, setDisplayPreference, refreshPage])

  return (
    <FeatureContext.Provider value={value}>
      <SkipLink />
      <ProgressBar routeKey={`${location.pathname}${location.search}`} />

      {!online ? (
        <div className="fp-status-chip fp-offline" role="status">
          <WifiOff aria-hidden="true" /> Offline — showing saved data
        </div>
      ) : null}
      {visiblePending.length > 0 ? (
        <div className="fp-status-chip fp-queued" role="status">
          <RefreshCw aria-hidden="true" /> {pluralize(visiblePending.length, 'order')} awaiting server confirmation
        </div>
      ) : null}

      {showExpiry ? (
        <div className="fp-expiry" role="alert">
          <CircleAlert aria-hidden="true" />
          <span>This session expires in about {Math.max(1, Math.ceil(remaining / 60000))} minutes.</span>
          <button type="button" className="btn btn-secondary" onClick={refreshPage}>Refresh data</button>
          <button type="button" className="btn btn-ghost" onClick={safeSignOut}>Sign out</button>
          <button type="button" className="link-button" onClick={() => setDismissedExpiry(expiryKey)}>Dismiss</button>
        </div>
      ) : null}

      <FeatureErrorBoundary onReset={refreshPage}>{children}</FeatureErrorBoundary>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement?.message ?? ''}
      </div>
      <Toasts items={toasts} onDismiss={dismissToast} />

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        message={confirmState?.message ?? ''}
        confirmLabel={confirmState?.confirmLabel}
        tone={confirmState?.tone}
        onConfirm={() => closeConfirm(true)}
        onCancel={() => closeConfirm(false)}
      />
      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} actions={commandActions} />
      <ShortcutHelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <NotificationDialog open={notificationsOpen} onClose={() => setNotificationsOpen(false)} items={allNotifications} />
      <DisplayPreferencesDialog
        open={displayOpen}
        onClose={() => setDisplayOpen(false)}
        preferences={display}
        onChange={setDisplayPreference}
      />
    </FeatureContext.Provider>
  )
}

export function useFeature(): FeatureContextValue {
  const context = useContext(FeatureContext)
  if (!context) throw new Error('useFeature must be used inside FeatureProvider')
  return context
}
