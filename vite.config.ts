// Vite 설정: GitHub Pages 하위 경로(/password-vault/)로 빌드하고, 업데이트 확인용 version.json을 함께 낸다
import { defineConfig } from 'vite';
import { BUILD_ID } from './build-id';
export default defineConfig({
  base: '/password-vault/',
  build: { target: 'es2022' },
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [
    {
      name: 'version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) });
      },
    },
  ],
});
