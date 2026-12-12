# shop-app UI review screenshots

Captured with Playwright (chromium) against the Vite dev server with all
`/api/user` and `/api/bills` requests mocked. Session seeded via
`localStorage['ll_shop_session']`; theme via `localStorage['lovelaundry-theme']`.

- Routes: `/login`, `/register`, `/about`, `/` (Today), `/orders`,
  `/orders/new`, `/bills`, `/features`
- Widths: 360, 768, 1280 px · Themes: light, dark
- Layout: `<width>/<theme>/<route>.png` (full page)

Audit result: no horizontal overflow, no console/page errors, no interactive
elements below 44 px at ≤768 px widths, on every route in both themes.

Regenerate:

```sh
npm run dev -- --port 5174
OUT_DIR=docs/ui-review/shop-app BASE_URL=http://localhost:5174 \
  node /path/to/shoot-shop.mjs
```
