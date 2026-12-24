// 구글(크롬)·애플 암호 앱 등에서 내보낸 CSV를 읽어 보관함 항목으로 옮긴다
import type * as kdbxweb from 'kdbxweb';
import { addEntry, getPassword, listEntries, type EntryInput } from './vault';

// RFC 4180 CSV: 따옴표 안의 쉼표·줄바꿈, ""로 쓴 따옴표, CRLF, 맨 앞 BOM을 처리한다.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

// 앱마다 머리글 이름이 달라서, 소문자로 바꾼 뒤 같은 뜻의 이름을 모두 받는다.
const ALIASES: Record<keyof EntryInput, string[]> = {
  title: ['title', 'name'],
  url: ['url', 'website', 'login_uri', 'web site'],
  username: ['username', 'user name', 'login', 'login_username', 'user'],
  password: ['password', 'login_password'],
  notes: ['notes', 'note', 'extra', 'comments'],
  otp: ['otpauth', 'otp', 'totp'],
};

export interface CsvImport {
  entries: EntryInput[];
  skippedNoPassword: number;
}

export function readPasswordCsv(text: string): CsvImport {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error('빈 파일이에요.');
  const names = header.map((h) => h.trim().toLowerCase());
  const col = (key: keyof EntryInput): number => names.findIndex((n) => ALIASES[key].includes(n));
  const idx = { title: col('title'), url: col('url'), username: col('username'), password: col('password'), notes: col('notes'), otp: col('otp') };
  if (idx.password < 0) throw new Error('암호 열을 찾지 못했어요. 구글이나 애플 암호에서 내보낸 CSV인지 확인해 주세요.');
  const get = (r: string[], i: number): string => (i >= 0 ? (r[i] ?? '').trim() : '');
  let skippedNoPassword = 0;
  const entries: EntryInput[] = [];
  for (const r of rows) {
    const password = i0(r, idx.password);
    if (!password) {
      skippedNoPassword++;
      continue;
    }
    const url = get(r, idx.url);
    const otp = get(r, idx.otp);
    entries.push({
      title: get(r, idx.title) || hostOf(url) || '(제목 없음)',
      url,
      username: get(r, idx.username),
      password,
      notes: get(r, idx.notes),
      ...(otp ? { otp } : {}),
    });
  }
  return { entries, skippedNoPassword };
}

// 암호는 앞뒤 공백도 암호일 수 있어서 자르지 않는다.
function i0(r: string[], i: number): string {
  return i >= 0 ? (r[i] ?? '') : '';
}

function hostOf(url: string): string {
  try {
    return new URL(url.includes('://') ? url : `https://${url}`).hostname;
  } catch {
    return '';
  }
}

const dupKey = (url: string, username: string, password: string): string => `${hostOf(url) || url}\u0000${username}\u0000${password}`;

function existingKeys(db: kdbxweb.Kdbx): Set<string> {
  return new Set(listEntries(db).map((e) => dupKey(e.url, e.username, getPassword(db, e.id))));
}

// 미리보기에서 처음부터 빼 둘 항목: 보관함에 이미 같은 주소·아이디·암호가 있는 것
export function markExisting(db: kdbxweb.Kdbx, entries: EntryInput[]): boolean[] {
  const existing = existingKeys(db);
  return entries.map((e) => existing.has(dupKey(e.url, e.username, e.password)));
}

// 이미 같은 주소·아이디·암호가 있는 항목은 건너뛴다(같은 파일을 두 번 가져와도 겹치지 않게).
export function importEntries(db: kdbxweb.Kdbx, entries: EntryInput[]): { added: number; duplicates: number } {
  const existing = existingKeys(db);
  let added = 0;
  let duplicates = 0;
  for (const e of entries) {
    const k = dupKey(e.url, e.username, e.password);
    if (existing.has(k)) {
      duplicates++;
      continue;
    }
    existing.add(k);
    addEntry(db, e);
    added++;
  }
  return { added, duplicates };
}
