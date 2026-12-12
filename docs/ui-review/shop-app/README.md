# shop-app UI review

Captured with Playwright (Chromium) against `vite dev` with the API mocked.
Every page was screenshotted at 360px, 768px and 1280px in light and dark
themes: `{360,768,1280}/{light,dark}/<route>.png`.

## Findings and fixes (this pass)

- **Touch targets below 44px everywhere at ≤768px** — buttons, icon buttons,
  nav links and selects were ~36–40px. Added a ≤1023px rule raising all
  interactive elements to 44px minimum (matching the compact-nav breakpoint).
- **No safe-area handling** — added `env(safe-area-inset-top)` padding on the
  sticky topbar and `safe-area-inset-bottom` on the footer for notched phones.
- **NewOrderPage** — renamed steps to Items → Review → Confirm; added a
  sticky running-total bar (lines · pieces, always visible, safe-area aware);
  quantity steppers (−/+ buttons, numeric keyboard kept); item search filter
  when there are more than 6 lines; and a real confirmation screen after the
  server accepts the order instead of an instant redirect. Double-submit was
  already guarded (`useSubmitGuard` + stable idempotency key).
- **TodayPage** — added a "Today" panel: orders raised today, pending
  pickups count, and the latest few order links. Refresh button and
  last-updated timestamp were already present.
- **SectionPage** — deleted; it was unrouted dead code (nav only contains
  real screens).

## Verified already in place

- Payment recording with idempotency key + payment history in the bill
  detail drawer; status filter (server) + outstanding toggle + search/sort.
- Offline indicator chip in the shell; order queue survives failed sends
  with retry; order form draft persistence.
- Login uses the shared `PasswordField` (show/hide) with aria wiring;
  Register is an access-request form with inline validation.
- `.env.production` was never committed; `.env.example` documents the vars.
- All chunks < 500 kB; no lazy routes needed at this size.
