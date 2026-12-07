/**
 * Resolves a stream or API URL so it plays reliably across:
 * - Electron Desktop (direct, webSecurity disabled + header injection)
 * - Capacitor Android / Android TV / iOS (native HTTP / cleartext enabled)
 * - Web Browser / Vite dev server (routes via built-in /api/proxy to avoid CORS)
 */
export function isElectronEnv(): boolean {
  return typeof window !== 'undefined' && Boolean(window.bashaDesktop?.isElectron);
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  return Boolean(w.Capacitor?.isNativePlatform?.());
}

export function resolveStreamUrl(
  rawUrl: string,
  useProxy: boolean,
  customUserAgent?: string
): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('blob:') || rawUrl.startsWith('data:') || rawUrl.startsWith('/api/proxy')) {
    return rawUrl;
  }

  // Electron and Capacitor native apps can access IPTV streams directly without browser CORS
  if (isElectronEnv() || isCapacitorNative() || !useProxy) {
    return rawUrl;
  }

  const uaParam = customUserAgent ? `&ua=${encodeURIComponent(customUserAgent)}` : '';
  return `/api/proxy?url=${encodeURIComponent(rawUrl)}${uaParam}`;
}

export async function fetchWithFallback(
  url: string,
  useProxy: boolean,
  customUserAgent?: string
): Promise<Response> {
  const target = resolveStreamUrl(url, useProxy, customUserAgent);
  try {
    const res = await fetch(target);
    if (res.ok) return res;
    // If direct fetch failed in browser, retry via proxy
    if (!target.startsWith('/api/proxy') && !isElectronEnv() && !isCapacitorNative()) {
      return await fetch(resolveStreamUrl(url, true, customUserAgent));
    }
    return res;
  } catch (err) {
    if (!target.startsWith('/api/proxy') && !isElectronEnv() && !isCapacitorNative()) {
      return await fetch(resolveStreamUrl(url, true, customUserAgent));
    }
    throw err;
  }
}
