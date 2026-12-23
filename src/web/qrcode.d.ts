// qrcode 패키지에 타입이 없어 쓰는 함수만 선언
declare module 'qrcode' {
  interface ToDataUrlOptions {
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
    margin?: number;
    width?: number;
    color?: { dark?: string; light?: string };
  }
  const QRCode: { toDataURL(text: string, options?: ToDataUrlOptions): Promise<string> };
  export default QRCode;
}
