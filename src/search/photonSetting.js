/**
 * The browser's Photon endpoint setting, read in one place. The Vite boundary
 * (build/vite.js) exposes only undefined (use the public service), null (off,
 * from an empty PHOTON_URL) or a validated https URL.
 */
export const PHOTON_SETTING = import.meta.env?.PHOTON_URL;

/** Normalize Photon configuration identically in browser builds and backend tools. */
export function photonEndpointSetting(value) {
  if (value === undefined) return undefined;
  const text = String(value ?? '').trim();
  if (!text || ['off', 'none', 'disabled'].includes(text.toLowerCase()))
    return null;
  try {
    const url = new URL(text);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
