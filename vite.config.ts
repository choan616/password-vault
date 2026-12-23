// Vite 설정: GitHub Pages 하위 경로(/password-vault/)로 빌드
import { defineConfig } from 'vite';
export default defineConfig({
  base: '/password-vault/',
  build: { target: 'es2022' },
});
