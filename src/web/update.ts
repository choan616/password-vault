// 새 버전 감지: 배포된 version.json의 빌드 식별자가 지금 앱과 다르면 알린다
import { isExtension } from './platform';

declare const __BUILD_ID__: string;

// 확장은 설치된 파일로 돌아서, 웹앱이 배포된 주소의 version.json을 본다.
const VERSION_URL = isExtension
  ? 'https://choan616.github.io/password-vault/version.json'
  : `${import.meta.env.BASE_URL}version.json`;

export const EXTENSION_DOWNLOAD_URL = 'https://github.com/choan616/password-vault/actions';

export async function hasNewVersion(): Promise<boolean> {
  if (__BUILD_ID__ === 'dev') return false;
  try {
    const res = await fetch(VERSION_URL, { cache: 'no-store' });
    if (!res.ok) return false;
    const { build } = (await res.json()) as { build?: unknown };
    return typeof build === 'string' && build !== 'dev' && build !== __BUILD_ID__;
  } catch {
    return false; // 오프라인이면 조용히 넘어간다.
  }
}
