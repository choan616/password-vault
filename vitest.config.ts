// vitest 설정: 노드 환경에서 WebCrypto로 테스트
import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { environment: 'node', testTimeout: 20000 } });
