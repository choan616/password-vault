// 항목 하나를 보관함 전송 키로 암호화해 QR 문자열로 만들고 되돌리는 모듈
import * as kdbxweb from 'kdbxweb';
import { addEntry, getPassword, getTransferKey, listEntries, updateEntry, type EntryInput } from './vault';

const PREFIX = 'PV1:';
const AAD = new TextEncoder().encode('pv-transfer-v1');
// QR 한 장(버전 40, 오류 정정 L)에 문자로 넣을 수 있는 대략의 한도보다 작게 잡는다.
export const MAX_QR_CHARS = 2000;
export const DEFAULT_MAX_AGE_MS = 10 * 60 * 1000;

interface Payload {
  v: 1;
  ts: number;
  entry: EntryInput;
}

function toBase64Url(bytes: Uint8Array): string {
  return kdbxweb.ByteUtils.bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  return kdbxweb.ByteUtils.base64ToBytes(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
}

function keyBytes(db: kdbxweb.Kdbx): Uint8Array<ArrayBuffer> {
  return new Uint8Array(kdbxweb.ByteUtils.base64ToBytes(getTransferKey(db)));
}

// 두 기기가 같은 보관함인지 눈으로 맞춰 보는 짧은 지문. 전송 키 해시의 앞 3바이트라
// QR 밖에 드러나도 키를 알아낼 수 없다.
export async function vaultFingerprint(db: kdbxweb.Kdbx): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', keyBytes(db)));
  return [...hash.slice(0, 3)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

async function importKey(db: kdbxweb.Kdbx, usage: KeyUsage): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', keyBytes(db), 'AES-GCM', false, [usage]);
}

export async function encodeEntryForQr(db: kdbxweb.Kdbx, id: string, now = Date.now()): Promise<string> {
  const entry = listEntries(db).find((e) => e.id === id);
  if (!entry) throw new Error('항목을 찾을 수 없음');
  const payload: Payload = {
    v: 1,
    ts: now,
    entry: {
      title: entry.title,
      username: entry.username,
      password: getPassword(db, id),
      url: entry.url,
      notes: entry.notes,
    },
  };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await importKey(db, 'encrypt');
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, plain));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv);
  out.set(cipher, iv.length);
  const text = `${PREFIX}${await vaultFingerprint(db)}:${toBase64Url(out)}`;
  if (text.length > MAX_QR_CHARS) throw new Error('항목이 커서 QR 한 장에 담을 수 없음(메모를 줄여 주세요)');
  return text;
}

export async function decodeEntryFromQr(
  db: kdbxweb.Kdbx,
  text: string,
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
): Promise<EntryInput> {
  if (!text.startsWith(PREFIX)) throw new Error('이 앱의 QR이 아님');
  const [senderPrint, body] = text.slice(PREFIX.length).split(':');
  if (!body) throw new Error('예전 형식이거나 손상된 QR(보내는 쪽 금고를 새로 고침해 주세요)');
  const myPrint = await vaultFingerprint(db);
  if (senderPrint !== myPrint) {
    throw new Error(`다른 보관함의 QR(보낸 쪽 지문 ${senderPrint}, 이 기기 지문 ${myPrint})`);
  }
  const bytes = new Uint8Array(fromBase64Url(body));
  if (bytes.length < 12 + 16) throw new Error('QR 내용이 손상됨');
  const key = await importKey(db, 'decrypt');
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: AAD },
      key,
      bytes.slice(12),
    );
  } catch {
    // 지문은 같은데 열리지 않으면 QR이 잘못 읽혔거나 내용이 바뀐 경우
    throw new Error('QR을 제대로 읽지 못함(다시 찍어 주세요)');
  }
  const payload = JSON.parse(new TextDecoder().decode(plain)) as Payload;
  if (payload.v !== 1) throw new Error('지원하지 않는 QR 버전');
  if (now - payload.ts > maxAgeMs) throw new Error('오래된 QR(다시 띄워 주세요)');
  return payload.entry;
}

// 같은 제목·주소·아이디가 이미 있으면 덮어쓰고, 없으면 새로 넣는다.
export async function receiveEntryFromQr(
  db: kdbxweb.Kdbx,
  text: string,
  now = Date.now(),
): Promise<{ action: 'added' | 'updated'; id: string }> {
  const input = await decodeEntryFromQr(db, text, now);
  const same = listEntries(db).find(
    (e) => e.title === input.title && e.url === input.url && e.username === input.username,
  );
  if (same) {
    updateEntry(db, same.id, input);
    return { action: 'updated', id: same.id };
  }
  return { action: 'added', id: addEntry(db, input) };
}
