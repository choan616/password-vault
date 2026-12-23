// 웹앱 진입점: 화면을 띄우고 오프라인용 서비스 워커를 등록
import './style.css';
import { mount } from './app';

mount(document.getElementById('app')!);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
}
