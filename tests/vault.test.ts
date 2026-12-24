// 보관함 만들기·열기·저장과 항목 다루기를 확인하는 테스트
import { describe, expect, it } from 'vitest';
import * as kdbxweb from 'kdbxweb';
import {
  addEntry,
  createVault,
  findByUrl,
  getPassword,
  listEntries,
  openVault,
  removeEntry,
  saveVault,
  updateEntry,
  getTransferKey,
  ensureTransferKey,
  generatePassword,
  describeOpenError,
  type KdfOptions,
} from '../src/core/vault';

// 테스트 속도를 위해 메모리만 줄인다. 실제 앱은 DEFAULT_KDF를 쓴다.
const FAST: KdfOptions = { memoryKiB: 1024, iterations: 2, parallelism: 1 };
const sample = { title: '네이버', username: 'choan', password: 'p@ss-한글-1', url: 'https://nid.naver.com/login', notes: '' };

describe('vault', () => {
  it('만든 보관함을 저장하고 같은 암호로 다시 연다', async () => {
    const db = createVault('master-pw', '내 보관함', FAST);
    const id = addEntry(db, sample);
    const bytes = await saveVault(db);
    const reopened = await openVault(bytes, 'master-pw');
    const list = listEntries(reopened);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, title: '네이버', username: 'choan' });
    expect(getPassword(reopened, id)).toBe('p@ss-한글-1');
  });

  it('KDBX4와 Argon2id로 저장한다', async () => {
    const db = createVault('master-pw', 'v', FAST);
    const reopened = await openVault(await saveVault(db), 'master-pw');
    expect(reopened.versionMajor).toBe(4);
    const uuid = reopened.header.kdfParameters!.get('$UUID') as ArrayBuffer;
    expect(kdbxweb.ByteUtils.bytesToBase64(uuid)).toBe(kdbxweb.Consts.KdfId.Argon2id);
  });

  it('틀린 마스터 암호로는 열리지 않고, 틀린 암호로 알아본다', async () => {
    const bytes = await saveVault(createVault('master-pw', 'v', FAST));
    const err = await openVault(bytes, 'wrong').catch((e) => e);
    expect(describeOpenError(err)).toMatchObject({ wrongPassword: true });
  });

  it('손상된 파일은 틀린 암호와 구분한다', async () => {
    const err = await openVault(new Uint8Array([1, 2, 3, 4]).buffer, 'master-pw').catch((e) => e);
    expect(describeOpenError(err).wrongPassword).toBe(false);
  });

  it('빈 마스터 암호는 거부한다', () => {
    expect(() => createVault('', 'v', FAST)).toThrow();
  });

  it('목록에는 암호가 들어 있지 않다', () => {
    const db = createVault('master-pw', 'v', FAST);
    addEntry(db, sample);
    expect(JSON.stringify(listEntries(db))).not.toContain('p@ss');
  });

  it('항목을 고치고 지운다', async () => {
    const db = createVault('master-pw', 'v', FAST);
    const id = addEntry(db, sample);
    updateEntry(db, id, { password: 'new-pw' });
    expect(getPassword(db, id)).toBe('new-pw');
    removeEntry(db, id);
    expect(listEntries(db)).toHaveLength(0);
    const reopened = await openVault(await saveVault(db), 'master-pw');
    expect(listEntries(reopened)).toHaveLength(0);
  });

  it('주소는 같은 호스트와 하위 도메인만 맞춘다', () => {
    const db = createVault('master-pw', 'v', FAST);
    addEntry(db, { ...sample, url: 'naver.com' });
    expect(findByUrl(db, 'https://nid.naver.com/login')).toHaveLength(1);
    expect(findByUrl(db, 'https://naver.com.evil.example/login')).toHaveLength(0);
    expect(findByUrl(db, 'https://evilnaver.com')).toHaveLength(0);
  });

  it('전송 키는 저장 후에도 유지된다', async () => {
    const db = createVault('master-pw', 'v', FAST);
    const key = getTransferKey(db);
    const reopened = await openVault(await saveVault(db), 'master-pw');
    expect(getTransferKey(reopened)).toBe(key);
  });

  it('전송 키가 없는 보관함에는 한 번만 넣는다', () => {
    const db = createVault('master-pw', 'v', FAST);
    db.meta.customData.delete('pv.transferKey');
    expect(ensureTransferKey(db)).toBe(true);
    const key = getTransferKey(db);
    expect(ensureTransferKey(db)).toBe(false);
    expect(getTransferKey(db)).toBe(key);
  });

  it('암호 생성기는 길이를 지키고 매번 다르다', () => {
    const a = generatePassword(24);
    expect(a).toHaveLength(24);
    expect(generatePassword(24)).not.toBe(a);
    expect(a).not.toMatch(/[0O1lI]/);
  });
});
