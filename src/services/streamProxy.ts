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
    if (!target.includes('/proxy?url=') && !isElectronEnv()) {
      return await fetch(resolveStreamUrl(url, true, customUserAgent));
    }
    return res;
  } catch (err) {
    if (!target.includes('/proxy?url=') && !isElectronEnv()) {
      return await fetch(resolveStreamUrl(url, true, customUserAgent));
    }
    throw err;
  }
}
