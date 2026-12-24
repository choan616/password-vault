// 웹앱 진입점: 화면을 띄우고 오프라인용 서비스 워커를 등록
import './fonts/fonts.css';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './style.css';
import { mount } from './app';
import { isExtension } from './platform';

mount(document.getElementById('app')!);

// 확장은 파일이 이미 설치돼 있어 오프라인 서비스 워커가 필요 없다.
if ('serviceWorker' in navigator && import.meta.env.PROD && !isExtension) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
}
