// QR로 항목 하나를 보내고 받는 과정을 확인하는 테스트
import { describe, expect, it } from 'vitest';
import { addEntry, createVault, getPassword, listEntries, openVault, saveVault, type KdfOptions } from '../src/core/vault';
import { decodeEntryFromQr, encodeEntryForQr, receiveEntryFromQr, vaultFingerprint } from '../src/core/transfer';

const FAST: KdfOptions = { memoryKiB: 1024, iterations: 2, parallelism: 1 };
const sample = { title: 'GitHub', username: 'choan616', password: 'gh-secret-123', url: 'https://github.com/login', notes: '메모' };

async function twoDevices() {
  const pc = createVault('master-pw', 'v', FAST);
  // 처음 한 번 파일을 옮긴 아이폰 쪽 보관함
  const phone = await openVault(await saveVault(pc), 'master-pw');
  return { pc, phone };
}

describe('transfer', () => {
  it('PC에서 띄운 QR을 아이폰 보관함이 받아 저장한다', async () => {
    const { pc, phone } = await twoDevices();
    const id = addEntry(pc, sample);
    const qr = await encodeEntryForQr(pc, id);
    expect(qr.startsWith('PV1:')).toBe(true);
    expect(qr).not.toContain('gh-secret');
    const result = await receiveEntryFromQr(phone, qr);
    expect(result.action).toBe('added');
    expect(getPassword(phone, result.id)).toBe('gh-secret-123');
  });

  it('같은 항목을 다시 받으면 새로 만들지 않고 고친다', async () => {
    const { pc, phone } = await twoDevices();
    const id = addEntry(pc, sample);
    await receiveEntryFromQr(phone, await encodeEntryForQr(pc, id));
    const second = await receiveEntryFromQr(phone, await encodeEntryForQr(pc, id));
    expect(second.action).toBe('updated');
    expect(listEntries(phone)).toHaveLength(1);
  });

  it('다른 보관함의 QR은 열지 못한다', async () => {
    const { pc } = await twoDevices();
    const stranger = createVault('master-pw', 'other', FAST);
    const qr = await encodeEntryForQr(pc, addEntry(pc, sample));
    await expect(decodeEntryFromQr(stranger, qr)).rejects.toThrow(/다른 보관함의 QR\(보낸 쪽 지문 [0-9A-F]{6}, 이 기기 지문 [0-9A-F]{6}\)/);
  });

  it('내용이 바뀐 QR은 거부한다', async () => {
    const { pc, phone } = await twoDevices();
    const qr = await encodeEntryForQr(pc, addEntry(pc, sample));
    const last = qr.at(-2) === 'A' ? 'B' : 'A';
    const tampered = qr.slice(0, -2) + last + qr.slice(-1);
    await expect(decodeEntryFromQr(phone, tampered)).rejects.toThrow('QR을 제대로 읽지 못함');
  });

  it('10분이 지난 QR은 거부한다', async () => {
    const { pc, phone } = await twoDevices();
    const t0 = 1_700_000_000_000;
    const qr = await encodeEntryForQr(pc, addEntry(pc, sample), t0);
    await expect(decodeEntryFromQr(phone, qr, t0 + 11 * 60 * 1000)).rejects.toThrow('오래된 QR');
    await expect(decodeEntryFromQr(phone, qr, t0 + 60 * 1000)).resolves.toMatchObject({ title: 'GitHub' });
  });

  it('이 앱 QR이 아니면 거부한다', async () => {
    const { phone } = await twoDevices();
    await expect(decodeEntryFromQr(phone, 'https://example.com')).rejects.toThrow('이 앱의 QR이 아님');
  });

  it('파일을 옮긴 두 기기는 지문이 같고, 다른 보관함은 다르다', async () => {
    const { pc, phone } = await twoDevices();
    expect(await vaultFingerprint(phone)).toBe(await vaultFingerprint(pc));
    expect(await vaultFingerprint(createVault('master-pw', 'x', FAST))).not.toBe(await vaultFingerprint(pc));
  });

  it('지문이 없는 예전 형식 QR은 알아보게 거부한다', async () => {
    const { phone } = await twoDevices();
    await expect(decodeEntryFromQr(phone, 'PV1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).rejects.toThrow('예전 형식');
  });
});
