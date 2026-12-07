/**
 * Converts an SRT subtitle file (including Arabic UTF-8 or Windows-1256)
 * into a WebVTT blob URL so HTML5 <track> renders it cleanly with RTL support.
 */
export async function loadSubtitleFileAsVttUrl(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buffer);

  // If decoded text has replacement chars, fallback to Windows-1256 (common for Arabic SRTs)
  if (text.includes('\uFFFD')) {
    try {
      text = new TextDecoder('windows-1256').decode(buffer);
    } catch {
      // keep utf-8
    }
  }

  const trimmed = text.trim();
  const vtt = trimmed.startsWith('WEBVTT')
    ? trimmed
    : 'WEBVTT\n\n' +
      trimmed
        .replace(/\r+/g, '')
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');

  const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
  return URL.createObjectURL(blob);
}
