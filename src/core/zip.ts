// 아이폰 사파리 내보내기처럼 ZIP으로 온 파일에서 암호 CSV 하나를 꺼낸다(외부 라이브러리 없이 브라우저 압축 해제 사용)
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function isZip(bytes: ArrayBuffer): boolean {
  return bytes.byteLength >= 4 && new DataView(bytes).getUint32(0, true) === LOCAL;
}

interface ZipEntry {
  name: string;
  method: number;
  encrypted: boolean;
  compressedSize: number;
  localOffset: number;
}

function readEntries(bytes: ArrayBuffer): ZipEntry[] {
  const view = new DataView(bytes);
  // 끝부분 목록 위치는 파일 끝에서 거꾸로 찾는다(주석이 붙으면 최대 65535바이트 더 앞).
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 22 - 65535); i--) {
    if (view.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP 파일을 읽지 못했어요.');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== CENTRAL) throw new Error('ZIP 파일을 읽지 못했어요.');
    const nameLen = view.getUint16(p + 28, true);
    entries.push({
      name: decoder.decode(new Uint8Array(bytes, p + 46, nameLen)),
      encrypted: (view.getUint16(p + 8, true) & 1) === 1,
      method: view.getUint16(p + 10, true),
      compressedSize: view.getUint32(p + 20, true),
      localOffset: view.getUint32(p + 42, true),
    });
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return entries;
}

async function inflateRaw(data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).arrayBuffer();
}

// 이름에 password가 들어간 CSV를 먼저, 없으면 첫 CSV를 고른다(맥이 넣는 __MACOSX 폴더는 뺀다).
export async function readCsvFromZip(bytes: ArrayBuffer): Promise<{ name: string; text: string }> {
  const csvs = readEntries(bytes).filter((e) => /\.csv$/i.test(e.name) && !e.name.startsWith('__MACOSX/'));
  const entry = csvs.find((e) => /password/i.test(e.name)) ?? csvs[0];
  if (!entry) throw new Error('ZIP 안에서 CSV 파일을 찾지 못했어요.');
  if (entry.encrypted) throw new Error('암호가 걸린 ZIP은 열 수 없어요. 파일 앱에서 먼저 풀어 주세요.');
  const view = new DataView(bytes);
  const p = entry.localOffset;
  if (view.getUint32(p, true) !== LOCAL) throw new Error('ZIP 파일을 읽지 못했어요.');
  const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true);
  const data = new Uint8Array(bytes, start, entry.compressedSize);
  let raw: ArrayBuffer;
  if (entry.method === 0) raw = data.slice().buffer;
  else if (entry.method === 8) raw = await inflateRaw(data);
  else throw new Error('이 ZIP 압축 방식은 읽을 수 없어요. 파일 앱에서 먼저 풀어 주세요.');
  return { name: entry.name.split('/').pop() ?? entry.name, text: new TextDecoder().decode(raw) };
}
