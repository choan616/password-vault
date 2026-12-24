// 지문·Face ID로 열기: 패스키(WebAuthn PRF)가 주는 비밀값으로 마스터 암호를 감싸 이 기기에만 저장
import { clearBio, loadBio, saveBio, type BioRecord } from './storage';

// PRF 확장은 아직 모든 타입 정의에 없어서 쓰는 모양만 적는다.
interface PrfOutputs {
  enabled?: boolean;
  results?: { first?: ArrayBuffer };
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function random(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n));
}

function prfOf(cred: Credential | null): PrfOutputs | undefined {
  const pk = cred as PublicKeyCredential | null;
  return (pk?.getClientExtensionResults() as { prf?: PrfOutputs } | undefined)?.prf;
}

async function aesKey(prf: ArrayBuffer): Promise<CryptoKey> {
  // PRF 결과를 그대로 쓰지 않고 HKDF로 한 번 더 뽑아 용도를 고정한다.
  const base = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('pv-biometric-v1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function evalPrf(credentialId: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: random(32), // 서버가 없어 검증할 상대가 없다. PRF 값만 쓴다.
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: credentialId }],
      userVerification: 'required',
      timeout: 60_000,
      extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
    },
  });
  const first = prfOf(cred)?.results?.first;
  if (!first) throw new Error('이 기기나 브라우저는 지문 열기에 필요한 기능(PRF)을 지원하지 않아요.');
  return first;
}

export async function biometricAvailable(): Promise<boolean> {
  try {
    return !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

export async function biometricEnabled(): Promise<boolean> {
  return (await loadBio()) !== undefined;
}

export function getBioRecord(): Promise<BioRecord | undefined> {
  return loadBio();
}

export async function enableBiometric(masterPassword: string): Promise<void> {
  const salt = random(32);
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'My Passholder', id: location.hostname },
      user: { id: random(16), name: 'My Passholder 보관함', displayName: 'My Passholder' },
      challenge: random(32),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
      timeout: 60_000,
      extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
    },
  });
  const pk = cred as PublicKeyCredential | null;
  if (!pk) throw new Error('패스키를 만들지 못했어요.');
  const prf = prfOf(pk);
  if (prf?.enabled === false) throw new Error('이 기기나 브라우저는 지문 열기에 필요한 기능(PRF)을 지원하지 않아요.');
  const credentialId = new Uint8Array(pk.rawId);
  // 만들 때 PRF 값을 바로 주지 않는 기기가 있어 한 번 더 인증해 받는다.
  const secret = prf?.results?.first ?? (await evalPrf(credentialId, salt));
  const iv = random(12);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), enc.encode(masterPassword));
  const record: BioRecord = { credentialId: credentialId.buffer, salt: salt.buffer, iv: iv.buffer, cipher };
  await saveBio(record);
}

// 성공하면 저장해 둔 마스터 암호를 돌려준다. 실패하면 오류를 던진다.
// 사파리는 클릭 직후에 생체 인증을 불러야 허용하므로, 기록은 미리 읽어 넘긴다.
export async function unlockWithBiometric(record: BioRecord): Promise<string> {
  const secret = await evalPrf(new Uint8Array(record.credentialId), new Uint8Array(record.salt));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(record.iv) }, await aesKey(secret), record.cipher);
  return dec.decode(plain);
}

export async function disableBiometric(): Promise<void> {
  await clearBio();
}
