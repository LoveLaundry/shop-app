export interface NavItem {
  path: string
  label: string
  /** The real endpoint this screen consumes. */
  endpoint: string
  blurb: string
}

export const appConfig = {
  title: 'Shop Portal',
  tagline: 'Your bills, balances and statements with each laundry',
  authKind: 'client' as 'staff' | 'client',
  /**
   * The account side this portal signs in. It is sent explicitly at sign-in
   * so the server never has to infer the portal from a shared username.
   */
  clientType: 'SHOP' as 'SHOP' | 'HOTEL',
  loginPath: '/client/auth/login',
  statusPath: '/client/auth/status',
  nav: [
    {
      "path": "/",
      "label": "Account",
      "endpoint": "GET /client-portal/shop/summary",
      "blurb": "Open bills, balance and what was invoiced this month."
    },
    {
      "path": "/bills",
      "label": "Bills",
      "endpoint": "GET /client-portal/shop/bills",
      "blurb": "Every bill this shop has with the current laundry."
    },
    {
      "path": "/orders",
      "label": "Orders",
      "endpoint": "GET /client-portal/shop/orders",
      "blurb": "Orders you raised and what the laundry counted in."
    },
    {
      "path": "/quotations",
      "label": "Quotations",
      "endpoint": "GET /client-portal/shop/quotation-catalog",
      "blurb": "The price lists your laundry has connected to this shop."
    },
    {
      "path": "/orders/new",
      "label": "POS",
      "endpoint": "GET /client-portal/shop/quotation-catalog",
      "blurb": "Build a laundry order from your quotation catalog."
    },
    {
      "path": "/statement",
      "label": "Statement",
      "endpoint": "GET /client-portal/shop/statement",
      "blurb": "Bills and receipts for a period, with opening and closing balances."
    }
  ] as NavItem[],
}
