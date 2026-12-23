// kdbxweb에 hash-wasm Argon2 구현을 연결하는 모듈
import * as kdbxweb from 'kdbxweb';
import { argon2d, argon2id } from 'hash-wasm';

let installed = false;

// kdbxweb는 Argon2를 내장하지 않아서 앱 시작 때 한 번 연결해야 한다.
export function installArgon2(): void {
  if (installed) return;
  kdbxweb.CryptoEngine.setArgon2Impl(
    async (password, salt, memory, iterations, length, parallelism, type, version) => {
      if (version !== 0x13) {
        // hash-wasm은 Argon2 1.3만 지원한다. 1.0 파일은 열지 않는다.
        throw new Error('지원하지 않는 Argon2 버전');
      }
      const options = {
        password: new Uint8Array(password),
        salt: new Uint8Array(salt),
        memorySize: memory, // kdbxweb가 KiB 단위로 넘긴다
        iterations,
        hashLength: length,
        parallelism,
        outputType: 'binary' as const,
      };
      const hash =
        type === kdbxweb.CryptoEngine.Argon2TypeArgon2id
          ? await argon2id(options)
          : await argon2d(options);
      return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength) as ArrayBuffer;
    },
  );
  installed = true;
}
