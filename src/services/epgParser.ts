import type { EpgProgram } from '../types/iptv';

/**
 * Parse XMLTV timestamp like "20261207143000 +0200" into epoch ms.
 */
function parseXmltvDate(raw: string): number {
  const m = raw.match(
    /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/
  );
  if (!m) return Date.now();
  const [, y, mo, d, h, mi, s, tz] = m;
  const isoTz = tz ? `${tz.slice(0, 3)}:${tz.slice(3)}` : 'Z';
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${isoTz}`;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Date.now() : t;
}

export function parseXmltv(xmlText: string): EpgProgram[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const nodes = doc.getElementsByTagName('programme');
  const programs: EpgProgram[] = [];

  const now = Date.now();
  const minWindow = now - 6 * 60 * 60 * 1000;
  const maxWindow = now + 24 * 60 * 60 * 1000;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const channelId = node.getAttribute('channel') || '';
    const startRaw = node.getAttribute('start') || '';
    const stopRaw = node.getAttribute('stop') || '';
    if (!channelId || !startRaw || !stopRaw) continue;

    const start = parseXmltvDate(startRaw);
    const end = parseXmltvDate(stopRaw);
    if (end < minWindow || start > maxWindow) continue;

    const title =
      node.getElementsByTagName('title')[0]?.textContent?.trim() || 'Program';
    const description =
      node.getElementsByTagName('desc')[0]?.textContent?.trim() || undefined;
    const category =
      node.getElementsByTagName('category')[0]?.textContent?.trim() || undefined;

    programs.push({
      id: `${channelId}_${start}`,
      channelId,
      title,
      description,
      start,
      end,
      category,
    });
  }

  return programs;
}
