/**
 * Browser sessions use same-origin httpOnly cookies. Production requests must
 * go through the app's same-origin proxy so the browser sends that cookie.
 */
export function apiBaseUrl(
  proxyPath: string,
  configuredUrl: string | undefined,
  isProduction: boolean,
): string {
  if (isProduction) return proxyPath
  return configuredUrl?.trim() || proxyPath
}
