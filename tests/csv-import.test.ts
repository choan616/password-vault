// 다른 앱에서 내보낸 CSV 읽기와 보관함으로 옮기기를 확인하는 테스트
import { describe, expect, it } from 'vitest';
import { importEntries, markExisting, parseCsv, readPasswordCsv } from '../src/core/csv-import';
import { createVault, getPassword, listEntries, type KdfOptions } from '../src/core/vault';

const FAST: KdfOptions = { memoryKiB: 1024, iterations: 2, parallelism: 1 };

describe('csv import', () => {
  it('따옴표 안의 쉼표·줄바꿈·따옴표와 BOM, CRLF를 읽는다', () => {
    const rows = parseCsv('\uFEFFa,b\r\n"x, y","줄\n바꿈"\r\n"say ""hi""",\r\n');
    expect(rows).toEqual([['a', 'b'], ['x, y', '줄\n바꿈'], ['say "hi"', '']]);
  });

  it('크롬(구글) 형식을 읽는다', () => {
    const csv = 'name,url,username,password,note\nnaver.com,https://nid.naver.com/login,choan,p@ss 1,메모\n';
    const { entries } = readPasswordCsv(csv);
    expect(entries).toEqual([{ title: 'naver.com', url: 'https://nid.naver.com/login', username: 'choan', password: 'p@ss 1', notes: '메모' }]);
  });

  it('애플 암호 형식을 읽고, 암호가 없는 줄은 건너뛴다', () => {
    const csv = 'Title,URL,Username,Password,Notes,OTPAuth\nGitHub,https://github.com/,me@example.com, sp ace ,,\n빈 줄,https://a.com,me,,,\n';
    const { entries, skippedNoPassword } = readPasswordCsv(csv);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ title: 'GitHub', username: 'me@example.com', password: ' sp ace ' });
    expect(skippedNoPassword).toBe(1);
  });

  it('애플 OTPAuth 열(2단계 인증 비밀)을 보관함 otp 칸에 남긴다', () => {
    const otp = 'otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';
    const { entries } = readPasswordCsv(`Title,URL,Username,Password,Notes,OTPAuth\nGitHub,https://github.com/,me,pw,,${otp}\n`);
    expect(entries[0].otp).toBe(otp);
    const db = createVault('master-pw', 'v', FAST);
    importEntries(db, entries);
    const entry = [...db.getDefaultGroup().allEntries()][0];
    const field = entry.fields.get('otp');
    expect(typeof field === 'string' ? field : field?.getText()).toBe(otp);
  });

  it('제목이 없으면 주소의 호스트를 제목으로 쓴다', () => {
    const { entries } = readPasswordCsv('url,username,password\nhttps://www.coupang.com/login,me,pw\n');
    expect(entries[0].title).toBe('www.coupang.com');
  });

  it('암호 열이 없는 파일은 거절한다', () => {
    expect(() => readPasswordCsv('name,url\na,b\n')).toThrow(/암호 열/);
  });

  it('보관함으로 옮기고, 같은 주소·아이디·암호는 두 번 넣지 않는다', () => {
    const db = createVault('master-pw', 'v', FAST);
    const { entries } = readPasswordCsv('name,url,username,password\nA,https://a.com/x,me,pw1\nB,https://b.com,me,pw2\n');
    expect(importEntries(db, entries)).toEqual({ added: 2, duplicates: 0 });
    expect(importEntries(db, entries)).toEqual({ added: 0, duplicates: 2 });
    const list = listEntries(db);
    expect(list).toHaveLength(2);
    expect(getPassword(db, list.find((e) => e.title === 'A')!.id)).toBe('pw1');
  });

  it('미리보기에서 보관함에 이미 있는 항목을 표시하고, 고른 항목만 넣는다', () => {
    const db = createVault('master-pw', 'v', FAST);
    const { entries } = readPasswordCsv('name,url,username,password\nA,https://a.com,me,pw1\nB,https://b.com,me,pw2\nC,https://c.com,me,pw3\n');
    importEntries(db, [entries[0]]);
    expect(markExisting(db, entries)).toEqual([true, false, false]);
    expect(importEntries(db, [entries[2]])).toEqual({ added: 1, duplicates: 0 });
    expect(listEntries(db).map((e) => e.title).sort()).toEqual(['A', 'C']);
  });
});
