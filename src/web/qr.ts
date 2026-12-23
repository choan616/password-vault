// QR 보내기(이미지 그리기)와 QR 받기(카메라 화면에서 읽기) 도우미
import QRCode from 'qrcode';
import jsQR from 'jsqr';

export function qrImage(text: string): Promise<string> {
  // 종이처럼 검정 무늬 + 흰 바탕으로 그려야 카메라가 잘 읽는다.
  return QRCode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, width: 640, color: { dark: '#000000', light: '#ffffff' } });
}

let activeStream: MediaStream | null = null;
let frameTimer: number | undefined;

export function stopCamera(): void {
  window.clearInterval(frameTimer);
  frameTimer = undefined;
  activeStream?.getTracks().forEach((t) => t.stop());
  activeStream = null;
}

// 뒤쪽 카메라를 켜고, 이 앱 QR(PV1:)을 찾으면 onFound를 한 번 부른다.
export async function startScanner(video: HTMLVideoElement, onFound: (text: string) => void): Promise<void> {
  stopCamera();
  activeStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  video.srcObject = activeStream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  frameTimer = window.setInterval(() => {
    if (!video.videoWidth) return;
    // 큰 화면을 그대로 읽으면 느려서 긴 변을 720px로 줄여 읽는다.
    const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });
    if (code?.data.startsWith('PV1:')) {
      stopCamera();
      onFound(code.data);
    }
  }, 250);
}
