declare module 'qrcode' {
  export function toDataURL(value: string, options?: { width?: number; margin?: number }): Promise<string>;
  const QRCode: { toDataURL: typeof toDataURL };
  export default QRCode;
}
