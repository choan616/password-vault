// 크롬 확장 빌드 설정: popup.html을 dist-ext로 빌드하고 매니페스트를 함께 넣는다
import { defineConfig } from 'vite';
import { BUILD_ID } from './build-id';
export default defineConfig({
  base: './',
  publicDir: 'ext-public',
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  build: {
    target: 'es2022',
    outDir: 'dist-ext',
    emptyOutDir: true,
    rollupOptions: { input: 'popup.html' },
  },
});
