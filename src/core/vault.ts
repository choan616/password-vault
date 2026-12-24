// KeePass(KDBX4) 보관함을 만들고 열고 저장하며 항목을 다루는 모듈
import * as kdbxweb from 'kdbxweb';
import { installArgon2 } from './argon2';

installArgon2();

export const TRANSFER_KEY_FIELD = 'pv.transferKey';
// 암호를 마지막으로 바꾼 때(항목별)와 바꿀 주기(보관함 전체). KeePass 사용자 데이터에 저장해 파일과 함께 다닌다.
export const PASSWORD_CHANGED_FIELD = 'pv.passwordChanged';
export const ROTATE_DAYS_FIELD = 'pv.rotateDays';
export const DEFAULT_ROTATE_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface KdfOptions {
  memoryKiB: number;
  iterations: number;
  parallelism: number;
}

// OWASP 최소(19MiB, 2회)보다 넉넉하게 잡은 기본값. 아이폰 실기기 속도는 확인 필요.
export const DEFAULT_KDF: KdfOptions = { memoryKiB: 64 * 1024, iterations: 2, parallelism: 1 };

export interface EntryInput {
  title: string;
  username: string;
  password: string;
  url: string;
  notes: string;
  // 2단계 인증 비밀(otpauth:// 주소). KeePassXC와 같은 'otp' 칸에 넣어 다른 KeePass 앱에서도 읽힌다.
  otp?: string;
}

export interface EntryView {
  id: string;
  title: string;
  username: string;
  url: string;
  notes: string;
  favorite: boolean;
  passwordChangedAt: number;
}

// 즐겨찾기는 KeePass 태그로 저장해 KeePassXC 등에서도 보인다.
export const FAVORITE_TAG = 'favorite';

function credentials(password: string): kdbxweb.Credentials {
  return new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString(password));
}

function setArgon2id(db: kdbxweb.Kdbx, kdf: KdfOptions): void {
  db.setKdf(kdbxweb.Consts.KdfId.Argon2id);
  const params = db.header.kdfParameters!;
  const { ValueType } = kdbxweb.VarDictionary;
  params.set('M', ValueType.UInt64, kdbxweb.Int64.from(kdf.memoryKiB * 1024));
  params.set('I', ValueType.UInt64, kdbxweb.Int64.from(kdf.iterations));
  params.set('P', ValueType.UInt32, kdf.parallelism);
}

function randomBase64(bytes: number): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return kdbxweb.ByteUtils.bytesToBase64(buf);
}

export function createVault(password: string, name: string, kdf: KdfOptions = DEFAULT_KDF): kdbxweb.Kdbx {
  if (password.length === 0) throw new Error('마스터 암호가 비어 있음');
  const db = kdbxweb.Kdbx.create(credentials(password), name);
  setArgon2id(db, kdf);
  // QR로 항목을 주고받을 때 쓰는 키. 보관함 파일 안에 암호화되어 들어가므로
  // 같은 파일과 마스터 암호를 가진 기기끼리만 공유된다.
  db.meta.customData.set(TRANSFER_KEY_FIELD, { value: randomBase64(32) });
  return db;
}

export async function openVault(data: ArrayBuffer, password: string): Promise<kdbxweb.Kdbx> {
  return kdbxweb.Kdbx.load(data, credentials(password));
}

export class DifferentVaultError extends Error {
  constructor() {
    super('다른 보관함에서 만든 파일이라 합칠 수 없어요.');
  }
}

// 다른 기기에서 내보낸 같은 보관함 파일을 합친다. 양쪽에서 새로 만든 항목은 모두 남고,
// 같은 항목을 양쪽에서 고쳤으면 나중에 고친 쪽이 남는다(KDBX 시간은 초 단위).
export async function mergeVaultFile(
  db: kdbxweb.Kdbx,
  bytes: ArrayBuffer,
  password: string,
): Promise<{ before: number; after: number }> {
  const remote = await openVault(bytes, password);
  if (!db.getDefaultGroup().uuid.equals(remote.getDefaultGroup().uuid)) throw new DifferentVaultError();
  const before = listEntries(db).length;
  db.merge(remote);
  return { before, after: listEntries(db).length };
}

// 여는 데 실패한 까닭을 사람이 읽을 문장으로. 틀린 암호와 다른 오류를 구분해야 원인을 찾을 수 있다.
export function describeOpenError(err: unknown): { wrongPassword: boolean; message: string } {
  if (err instanceof kdbxweb.KdbxError && err.code === kdbxweb.Consts.ErrorCodes.InvalidKey) {
    return { wrongPassword: true, message: '마스터 암호가 맞지 않아요.' };
  }
  const detail = err instanceof kdbxweb.KdbxError ? `${err.code}${err.message ? `: ${err.message}` : ''}` : String((err as Error)?.message ?? err);
  return { wrongPassword: false, message: `암호 문제가 아니라 다른 이유로 열지 못했어요(${detail}).` };
}

export async function saveVault(db: kdbxweb.Kdbx): Promise<ArrayBuffer> {
  return db.save();
}

function text(field: kdbxweb.KdbxEntryField | undefined): string {
  if (field === undefined) return '';
  return typeof field === 'string' ? field : field.getText();
}

function liveEntries(db: kdbxweb.Kdbx): kdbxweb.KdbxEntry[] {
  const binId = db.meta.recycleBinUuid?.id;
  return [...db.getDefaultGroup().allEntries()].filter((e) => !binId || e.parentGroup?.uuid.id !== binId);
}

function findEntry(db: kdbxweb.Kdbx, id: string): kdbxweb.KdbxEntry {
  const entry = liveEntries(db).find((e) => e.uuid.id === id);
  if (!entry) throw new Error('항목을 찾을 수 없음');
  return entry;
}

function writeFields(entry: kdbxweb.KdbxEntry, input: Partial<EntryInput>): void {
  if (input.title !== undefined) entry.fields.set('Title', input.title);
  if (input.username !== undefined) entry.fields.set('UserName', input.username);
  if (input.password !== undefined) entry.fields.set('Password', kdbxweb.ProtectedValue.fromString(input.password));
  if (input.url !== undefined) entry.fields.set('URL', input.url);
  if (input.notes !== undefined) entry.fields.set('Notes', input.notes);
  if (input.otp) entry.fields.set('otp', kdbxweb.ProtectedValue.fromString(input.otp));
}

function markPasswordChanged(entry: kdbxweb.KdbxEntry, when: Date): void {
  if (!entry.customData) entry.customData = new Map();
  entry.customData.set(PASSWORD_CHANGED_FIELD, { value: when.toISOString(), lastModified: when });
}

export function addEntry(db: kdbxweb.Kdbx, input: EntryInput): string {
  const entry = db.createEntry(db.getDefaultGroup());
  writeFields(entry, input);
  markPasswordChanged(entry, new Date());
  return entry.uuid.id;
}

export function updateEntry(db: kdbxweb.Kdbx, id: string, input: Partial<EntryInput>): void {
  const entry = findEntry(db, id);
  const passwordChanged = input.password !== undefined && input.password !== text(entry.fields.get('Password'));
  entry.pushHistory();
  writeFields(entry, input);
  entry.times.update();
  if (passwordChanged) markPasswordChanged(entry, new Date());
}

// 기록이 없는 항목(다른 앱에서 만든 항목 등)은 KeePass 변경 이력에서 지금 암호가 처음 쓰인 때를 찾는다.
function passwordChangedAt(entry: kdbxweb.KdbxEntry): number {
  const saved = entry.customData?.get(PASSWORD_CHANGED_FIELD)?.value;
  const parsed = saved ? Date.parse(saved) : NaN;
  if (!Number.isNaN(parsed)) return parsed;
  const current = text(entry.fields.get('Password'));
  const history = entry.history;
  for (let i = history.length - 1; i >= 0; i--) {
    if (text(history[i].fields.get('Password')) !== current) {
      const next = history[i + 1] ?? entry;
      return (next.times.lastModTime ?? entry.times.creationTime ?? new Date()).getTime();
    }
  }
  return (entry.times.creationTime ?? new Date()).getTime();
}

export function getRotateDays(db: kdbxweb.Kdbx): number {
  const days = Number(db.meta.customData.get(ROTATE_DAYS_FIELD)?.value);
  return Number.isInteger(days) && days > 0 ? days : DEFAULT_ROTATE_DAYS;
}

export function setRotateDays(db: kdbxweb.Kdbx, days: number): void {
  db.meta.customData.set(ROTATE_DAYS_FIELD, { value: String(days), lastModified: new Date() });
}

export function passwordAgeDays(e: EntryView, now = Date.now()): number {
  return Math.floor((now - e.passwordChangedAt) / DAY_MS);
}

// 바꿀 때가 된 항목: 주기보다 오래된 암호, 오래된 순서
export function dueForChange(db: kdbxweb.Kdbx, now = Date.now()): EntryView[] {
  const days = getRotateDays(db);
  return listEntries(db)
    .filter((e) => passwordAgeDays(e, now) >= days)
    .sort((a, b) => a.passwordChangedAt - b.passwordChangedAt);
}

export function setFavorite(db: kdbxweb.Kdbx, id: string, on: boolean): void {
  const entry = findEntry(db, id);
  const others = entry.tags.filter((t) => t !== FAVORITE_TAG);
  entry.tags = on ? [...others, FAVORITE_TAG] : others;
  entry.times.update();
}

export function removeEntry(db: kdbxweb.Kdbx, id: string): void {
  db.remove(findEntry(db, id));
}

function view(entry: kdbxweb.KdbxEntry): EntryView {
  return {
    id: entry.uuid.id,
    title: text(entry.fields.get('Title')),
    username: text(entry.fields.get('UserName')),
    url: text(entry.fields.get('URL')),
    notes: text(entry.fields.get('Notes')),
    favorite: entry.tags.includes(FAVORITE_TAG),
    passwordChangedAt: passwordChangedAt(entry),
  };
}

// 목록에는 암호를 넣지 않는다. 암호는 필요할 때 getPassword로만 꺼낸다.
export function listEntries(db: kdbxweb.Kdbx): EntryView[] {
  return liveEntries(db).map(view);
}

export function getPassword(db: kdbxweb.Kdbx, id: string): string {
  return text(findEntry(db, id).fields.get('Password'));
}

function hostOf(url: string): string | null {
  try {
    return new URL(url.includes('://') ? url : `https://${url}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

// 자동 채우기용. 저장된 주소와 지금 페이지의 호스트가 같거나 하위 도메인일 때만 맞다고 본다.
export function findByUrl(db: kdbxweb.Kdbx, pageUrl: string): EntryView[] {
  const page = hostOf(pageUrl);
  if (!page) return [];
  return listEntries(db).filter((e) => {
    const saved = hostOf(e.url);
    return saved !== null && (page === saved || page.endsWith(`.${saved}`));
  });
}

// KeePassXC 등 다른 앱에서 만든 보관함에는 전송 키가 없다. 가져올 때 한 번 넣어 준다.
export function ensureTransferKey(db: kdbxweb.Kdbx): boolean {
  if (db.meta.customData.get(TRANSFER_KEY_FIELD)?.value) return false;
  db.meta.customData.set(TRANSFER_KEY_FIELD, { value: randomBase64(32) });
  return true;
}

export function vaultName(db: kdbxweb.Kdbx): string {
  return db.meta.name || '내 보관함';
}

export function generatePassword(length = 20): string {
  // 헷갈리는 글자(0 O 1 l I)를 뺀 문자 집합. 거부 샘플링으로 치우침 없이 고른다.
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+';
  const out: string[] = [];
  const limit = 256 - (256 % chars.length);
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < limit && out.length < length) out.push(chars[b % chars.length]);
    }
  }
  return out.join('');
}

export function getTransferKey(db: kdbxweb.Kdbx): string {
  const value = db.meta.customData.get(TRANSFER_KEY_FIELD)?.value;
  if (!value) throw new Error('이 보관함에는 전송 키가 없음');
  return value;
}
