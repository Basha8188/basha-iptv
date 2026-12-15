export const APP_VERSION = '2.5.0';
export const GITHUB_REPO = 'Basha8188/basha-iptv';

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseNotes?: string;
  downloadUrl?: string;
  releasePageUrl: string;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const releasePageUrl = `https://github.com/${GITHUB_REPO}/releases`;
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 404) {
    return {
      hasUpdate: false,
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      releasePageUrl: `https://github.com/${GITHUB_REPO}/actions`,
    };
  }

  if (!res.ok) {
    throw new Error(`تعذر فحص التحديثات (${res.status})`);
  }

  const data = (await res.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    html_url?: string;
    assets?: Array<{ name?: string; browser_download_url?: string }>;
  };

  const latestVersion = (data.tag_name || data.name || APP_VERSION).replace(/^v/i, '').trim();
  const isAndroid = Boolean(window.BashaAndroid) || /Android/i.test(navigator.userAgent);
  const isWindows = !isAndroid && /Windows/i.test(navigator.userAgent);
  const assets = data.assets ?? [];
  const installer = isAndroid
    ? assets.find((asset) => /\.apk$/i.test(asset.name ?? '') && !/debug/i.test(asset.name ?? ''))
      ?? assets.find((asset) => /\.apk$/i.test(asset.name ?? ''))
    : isWindows ? assets.find((asset) => /\.exe$/i.test(asset.name ?? '')) : undefined;

  return {
    hasUpdate: compareSemver(latestVersion, APP_VERSION) > 0,
    currentVersion: APP_VERSION,
    latestVersion,
    releaseNotes: data.body?.trim(),
    downloadUrl: installer?.browser_download_url || data.html_url || releasePageUrl,
    releasePageUrl: data.html_url || releasePageUrl,
  };
}
