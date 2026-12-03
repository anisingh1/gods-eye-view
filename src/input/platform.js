/**
 * Whether the browser runs on macOS (or an iPad or iPhone with a keyboard),
 * where Command takes Ctrl's place.
 * @param {{platform?: string, userAgentData?: {platform?: string}}} [nav]
 */
export function isMacPlatform(nav = globalThis.navigator) {
  const platform = nav?.userAgentData?.platform || nav?.platform || '';
  return /mac|iphone|ipad|ipod/i.test(String(platform));
}
