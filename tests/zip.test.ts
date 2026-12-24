// 아이폰 사파리 내보내기 ZIP에서 암호 CSV를 꺼내는지 확인하는 테스트
import { describe, expect, it } from 'vitest';
import { isZip, readCsvFromZip } from '../src/core/zip';

async function deflateRaw(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 테스트용 최소 ZIP 만들기(CRC는 읽는 쪽이 보지 않아 0으로 둔다)
async function makeZip(files: { name: string; text: string; deflate?: boolean }[]): Promise<ArrayBuffer> {
  const enc = new TextEncoder();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const raw = enc.encode(f.text);
    const data = f.deflate ? await deflateRaw(raw) : raw;
    const method = f.deflate ? 8 : 0;
    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, name.length, true);
    const cd = new Uint8Array(46);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    chunks.push(local, name, data);
    central.push(cd, name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, end]).arrayBuffer();
}

describe('zip', () => {
  const csv = 'Title,URL,Username,Password,Notes,OTPAuth\n깃허브,https://github.com/,me,pw,,\n';

  it('압축된 ZIP에서 이름에 password가 들어간 CSV를 고른다', async () => {
    const zip = await makeZip([
      { name: 'Bookmarks.html', text: '<html></html>', deflate: true },
      { name: '__MACOSX/Passwords.csv', text: 'x', deflate: false },
      { name: 'Safari Export/Passwords.csv', text: csv, deflate: true },
    ]);
    expect(isZip(zip)).toBe(true);
    expect(await readCsvFromZip(zip)).toEqual({ name: 'Passwords.csv', text: csv });
  });

  it('압축하지 않은 ZIP도 읽는다', async () => {
    const zip = await makeZip([{ name: 'export.csv', text: csv }]);
    expect((await readCsvFromZip(zip)).text).toBe(csv);
  });

  it('CSV가 없으면 알려 준다', async () => {
    await expect(readCsvFromZip(await makeZip([{ name: 'a.txt', text: 'a' }]))).rejects.toThrow(/CSV 파일을 찾지 못했어요/);
  });

  it('CSV 파일은 ZIP으로 보지 않는다', () => {
    expect(isZip(new TextEncoder().encode(csv).buffer)).toBe(false);
  });
});
