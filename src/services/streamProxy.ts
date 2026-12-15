/// <reference types="vite/client" />

/**
 * Resolves a stream or API URL so it plays reliably across:
 * - Electron Desktop (direct, webSecurity disabled + header injection)
 * - Capacitor Android / Android TV (routes through embedded native Java proxy on 127.0.0.1:45891
 *   to bypass WebView CORS, inject clean User-Agent, follow redirects, and rewrite HLS manifests!)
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

export const ANDROID_LOCAL_PROXY_BASE = 'http://127.0.0.1:45891/proxy';
export const WEB_PROXY_BASE = import.meta.env.VITE_IPTV_PROXY_URL || (import.meta.env.DEV ? '/api/proxy' : '');

export function resolveStreamUrl(
  rawUrl: string,
  useProxy: boolean,
  customUserAgent?: string
): string {
  if (!rawUrl) return '';
  if (
    rawUrl.startsWith('blob:') ||
    rawUrl.startsWith('data:') ||
    rawUrl.startsWith('/api/proxy') ||
    rawUrl.startsWith(ANDROID_LOCAL_PROXY_BASE)
  ) {
    return rawUrl;
  }

  // Electron Desktop has webSecurity disabled and CORS header injection
  if (isElectronEnv() || !useProxy) {
    return rawUrl;
  }

  const uaParam = customUserAgent ? `&ua=${encodeURIComponent(customUserAgent)}` : '';

  // Android / Android TV Capacitor app uses embedded native Java proxy on 127.0.0.1:45891
  if (isCapacitorNative()) {
    return `${ANDROID_LOCAL_PROXY_BASE}?url=${encodeURIComponent(rawUrl)}${uaParam}`;
  }

  return WEB_PROXY_BASE ? `${WEB_PROXY_BASE}?url=${encodeURIComponent(rawUrl)}${uaParam}` : rawUrl;
}

export async function fetchWithFallback(
  url: string,
  useProxy: boolean,
  customUserAgent?: string
): Promise<Response> {
  const resolveFetchUrl = (proxy: boolean) => {
    const resolved = resolveStreamUrl(url, proxy, customUserAgent);
    return resolved !== url && resolved.includes('?url=') ? `${resolved}&raw=1` : resolved;
  };
  const target = resolveFetchUrl(useProxy);
  const fallback = resolveFetchUrl(!useProxy);
  try {
    const res = await fetch(target, { signal: AbortSignal.timeout(25000) });
    if (res.ok || target === fallback || useProxy && res.status !== 404) return res;
  } catch (error) {
    if (target === fallback) throw error;
  }
  return fetch(fallback, { signal: AbortSignal.timeout(25000) });
}
