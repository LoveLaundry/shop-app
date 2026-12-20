import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import {
  Accessibility,
  Bell,
  Building2,
  FileText,
  Info,
  Keyboard,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Search,
  ShoppingCart,
  Tags,
  UserRound,
  WashingMachine,
} from 'lucide-react'
import { appConfig } from '../config/app'
import { BeyondCredit } from '../ui/BeyondCredit'
import { useAuth } from '../auth/AuthContext'
import { ThemeSwitcher } from '../ll-theme'
import {
  BackToTop,
  Drawer,
  IconButton,
  NotificationBell,
  ScopeBadge,
  useFeature,
} from '../features/feature-pack'
import { associationRoleLabel, associationStatusLabel, friendlyRole, isActiveAssociation, relativeTime } from '../features/feature-pack/utils'
import { useLastLaundry, useScrolled, useSidebarCollapsed } from '../features/feature-pack/hooks'
import { useQuery } from '../api/hooks'
import clsx from 'clsx'

/** Only routes that exist in this app. Unbuilt screens get no fake links. */
const NAV_ICONS: Partial<Record<string, LucideIcon>> = {
  '/': LayoutDashboard,
  '/bills': ReceiptText,
  '/statement': FileText,
  '/orders': Package,
  '/orders/new': ShoppingCart,
  '/quotations': Tags,
  '/features': ListChecks,
  '/about': Info,
}

const FEATURE_LINK = {
  path: '/features',
  label: 'Feature guide',
  blurb: 'Browse the shipped frontend features and their source paths.',
}

type NavVariant = 'sidebar' | 'mobile' | 'drawer'

export function AppShell() {
  const { user, laundries, currentLaundry, switchLaundry, lastSignIn } = useAuth()
  const location = useLocation()
  const [collapsed, setCollapsed] = useSidebarCollapsed()
  const [lastLaundry, setLastLaundry] = useLastLaundry()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const switchedRef = useRef(false)
  const scrolled = useScrolled()
  const {
    safeSignOut,
    notifications,
    publishNotifications,
    openCommand,
    openNotifications,
    openDisplay,
    openShortcuts,
  } = useFeature()
  const navigate = useNavigate()

  // Live portal notices (outstanding bills) feed the same bell dialog the
  // pages use; a failed fetch simply leaves the local notices in place.
  const serverNotices = useQuery<{ items?: { type: string; ref_id: string; title: string; detail?: string | null; created_at?: string }[] }>(
    '/client-portal/notifications',
    { limit: 50 },
  )
  useEffect(() => {
    publishNotifications(
      'server',
      (serverNotices.data?.items ?? []).map((item) => ({
        id: `srv-${item.type}-${item.ref_id}`,
        title: item.title,
        detail: item.detail ?? '',
        tone: 'warning' as const,
        actionLabel: 'Open bills',
        onAction: () => navigate('/bills'),
      })),
    )
  }, [serverNotices.data, publishNotifications, navigate])

  // 5 — A route change always dismisses the mobile drawer.
  useEffect(() => {
    setDrawerOpen(false)
  }, [location.pathname])

  const activeLaundries = useMemo(() => laundries.filter(isActiveAssociation), [laundries])
  const canSwitch = activeLaundries.length > 1
  const activeAssociation = activeLaundries.find((item) => item.laundry_id === currentLaundry)
  const scope = user?.clientName ?? activeAssociation?.laundry_name ?? user?.laundry

  // 57 — Restore the last eligible laundry once associations are known.
  useEffect(() => {
    if (switchedRef.current || !lastLaundry || !activeLaundries.length) return
    if (currentLaundry && activeLaundries.some((item) => item.laundry_id === currentLaundry)) return
    const match = activeLaundries.find((item) => item.laundry_id === lastLaundry)
    if (!match || match.laundry_id === currentLaundry) return
    switchedRef.current = true
    void switchLaundry(match.laundry_id).catch(() => {
      setLastLaundry(null)
      switchedRef.current = false
    })
  }, [activeLaundries, currentLaundry, lastLaundry, setLastLaundry, switchLaundry])

  function isCurrent(path: string): boolean {
    return path === '/' ? location.pathname === '/' : location.pathname === path || location.pathname.startsWith(`${path}/`)
  }

  // One renderer drives the sidebar, the mobile strip and the drawer.
  function navLinks(variant: NavVariant): ReactNode {
    return [...appConfig.nav, FEATURE_LINK].map((item) => {
      const Icon = NAV_ICONS[item.path] ?? LayoutDashboard
      return (
        <NavLink
          key={item.path}
          to={item.path}
          end={item.path === '/'}
          aria-current={isCurrent(item.path) ? 'page' : undefined}
          title={item.blurb}
          className={({ isActive }) => clsx(
            variant === 'mobile' ? 'mobile-nav-link' : 'sidebar-link',
            isActive && 'is-active',
          )}
          onClick={() => setDrawerOpen(false)}
        >
          <Icon aria-hidden="true" />
          <span className={variant === 'mobile' ? undefined : 'sidebar-link-label'}>{item.label}</span>
        </NavLink>
      )
    })
  }

  function tenantSelect(): ReactNode {
    if (!canSwitch) return null
    return (
      <label className="select-wrap">
        <Building2 aria-hidden="true" />
        <span className="sr-only">Laundry</span>
        <select
          value={currentLaundry ?? ''}
          onChange={(event) => {
            setLastLaundry(event.target.value)
            void switchLaundry(event.target.value)
          }}
          className="field-input select-input scope-select"
        >
          {laundries
            .slice()
            .sort((a, b) => a.laundry_name.localeCompare(b.laundry_name))
            .map((item) => (
              <option key={item.laundry_id} value={item.laundry_id} disabled={!isActiveAssociation(item)}>
                {item.laundry_name || item.laundry_id}
                {item.status ? (isActiveAssociation(item) ? '' : ` (${associationStatusLabel(item).toLowerCase()})`) : ' (status pending verification)'}
              </option>
            ))}
        </select>
      </label>
    )
  }

  const currentLabel = location.pathname.startsWith('/orders/new')
    ? 'POS'
    : location.pathname === '/features'
      ? FEATURE_LINK.label
      : location.pathname === '/about'
        ? 'About this portal'
        : [...appConfig.nav, FEATURE_LINK].find((item) => isCurrent(item.path))?.label ?? appConfig.title

  return (
    <div className={clsx('app-shell', collapsed && 'is-collapsed')}>
      <aside className="app-sidebar" aria-label="Workspace sidebar">
        <div className="sidebar-brand">
          <span className="sidebar-mark" aria-hidden="true">
            <WashingMachine />
          </span>
          <p className="sidebar-title">{appConfig.title}</p>
          <IconButton
            label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            icon={collapsed ? PanelLeftOpen : PanelLeftClose}
            className="sidebar-collapse"
            onClick={() => setCollapsed((value) => !value)}
          />
        </div>

        <p className="sidebar-section">Workspace</p>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navLinks('sidebar')}
        </nav>

        <div className="sidebar-bottom">
          <NavLink
            to="/about"
            aria-current={isCurrent('/about') ? 'page' : undefined}
            className={({ isActive }) => clsx('sidebar-link', isActive && 'is-active')}
          >
            <Info aria-hidden="true" />
            <span className="sidebar-link-label">About this portal</span>
          </NavLink>
          <button type="button" onClick={safeSignOut} className="sidebar-link">
            <LogOut aria-hidden="true" />
            <span className="sidebar-link-label">Sign out</span>
          </button>
        </div>
      </aside>

      <div className="app-content">
        <header className={clsx('app-topbar', scrolled && 'fp-scrolled')}>
          <div className="topbar-main">
            <div className="topbar-title">
              <nav className="topbar-breadcrumb" aria-label="Breadcrumb">
                <span>Workspace</span>
                <span aria-hidden="true">/</span>
                <span aria-current="page">{currentLabel}</span>
              </nav>
              <p className="topbar-subtitle" title={scope ?? appConfig.tagline}>{scope ?? appConfig.tagline}</p>
            </div>

            <div className="topbar-actions">
              <div className="topbar-group fp-topbar-utility" role="group" aria-label="Tools">
                <IconButton label="Open command palette (Ctrl or Cmd plus K)" icon={Search} onClick={openCommand} />
                <NotificationBell count={notifications.length} onClick={openNotifications} />
                <IconButton label="Keyboard shortcuts (?)" icon={Keyboard} onClick={openShortcuts} />
                <IconButton label="Display preferences" icon={Accessibility} onClick={openDisplay} />
                <ThemeSwitcher compact className="fp-topbar-theme" />
              </div>

              <div className="topbar-group topbar-tenant" role="group" aria-label="Account scope">
                <ScopeBadge scope={scope} role={user?.role} clientType={appConfig.clientType} />
                {tenantSelect()}
              </div>

              <div className="topbar-group topbar-account" role="group" aria-label="Signed-in account">
                <IconButton label="Open navigation menu" icon={Menu} onClick={() => setDrawerOpen(true)} className="fp-menu-trigger" />
                <div className="app-user">
                  <span className="app-avatar" aria-hidden="true">
                    <UserRound />
                  </span>
                  <div className="user-meta">
                    <p className="user-name">{user?.name}</p>
                    <p className="user-role">{friendlyRole(user?.role)}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <nav className="mobile-nav" aria-label="Quick navigation">
            {navLinks('mobile')}
          </nav>
        </header>

        <main className="app-main" id="main-content" tabIndex={-1}>
          {/* Switching laundry replaces the token and scope. Remount the routed
              page so no query or form from the previous tenant survives. */}
          <Outlet key={currentLaundry ?? 'none'} />
        </main>

        <footer className="app-footer">
          <div className="app-footer-inner">
            <span>
              Account portal · Signed in as {user?.name ?? 'user'}
              {lastSignIn ? ` · Last sign-in ${relativeTime(lastSignIn.at)}` : ''}
            </span>
            <NavLink to="/about" className="text-link" aria-current={isCurrent('/about') ? 'page' : undefined}>
              <Info aria-hidden="true" />
              About this portal
            </NavLink>
            <BeyondCredit />
          </div>
        </footer>
      </div>

      <BackToTop />

      {/* 4 — The drawer uses the same focus trap as every other overlay. */}
      <Drawer open={drawerOpen} title="Navigation and tools" onClose={() => setDrawerOpen(false)}>
        <p className="panel-note">
          Signed in as {user?.name ?? 'user'} · {friendlyRole(user?.role)}
        </p>
        {activeAssociation ? (
          <p className="panel-note">
            {activeAssociation.laundry_name || activeAssociation.laundry_id} · {associationStatusLabel(activeAssociation)} · {associationRoleLabel(activeAssociation)}
          </p>
        ) : null}
        <nav className="fp-drawer-nav" aria-label="Drawer navigation">
          {navLinks('drawer')}
          <NavLink to="/about" className={({ isActive }) => clsx('sidebar-link', isActive && 'is-active')} onClick={() => setDrawerOpen(false)}>
            <Info aria-hidden="true" />
            About this portal
          </NavLink>
        </nav>
        <div className="fp-drawer-section">Account scope</div>
        {tenantSelect() ?? <p className="panel-note">{scope ?? 'This account is scoped to one laundry.'}</p>}
        <div className="fp-drawer-section">Tools</div>
        <div className="fp-drawer-actions">
          <button type="button" className="btn btn-secondary" onClick={() => { setDrawerOpen(false); openCommand() }}>
            <Search aria-hidden="true" /> Command palette
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => { setDrawerOpen(false); openNotifications() }}>
            <Bell aria-hidden="true" /> Notifications
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => { setDrawerOpen(false); openDisplay() }}>
            <Accessibility aria-hidden="true" /> Display
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => { setDrawerOpen(false); openShortcuts() }}>
            <Keyboard aria-hidden="true" /> Shortcuts
          </button>
          <ThemeSwitcher />
          <button
            type="button"
            className="btn btn-secondary"
            aria-pressed={collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
            {collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={safeSignOut}><LogOut aria-hidden="true" /> Sign out</button>
        </div>
      </Drawer>
    </div>
  )
}
