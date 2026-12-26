// 첫 글자 묶음 나누기를 확인하는 테스트
import { describe, expect, it } from 'vitest';
import { groupByInitial, initialOf } from '../src/core/initials';

describe('initials', () => {
  it('한글은 초성, 된소리는 예사소리, 영문은 대문자, 나머지는 #', () => {
    expect(initialOf('네이버')).toBe('ㄴ');
    expect(initialOf('쿠팡')).toBe('ㅋ');
    expect(initialOf('까페')).toBe('ㄱ');
    expect(initialOf('github')).toBe('G');
    expect(initialOf('  Apple')).toBe('A');
    expect(initialOf('11번가')).toBe('#');
    expect(initialOf('')).toBe('#');
  });

  it('한글 → 영문 → # 순서로 묶고 묶음 안은 가나다순', () => {
    const groups = groupByInitial([{ title: '토스' }, { title: 'GitHub' }, { title: '네이버' }, { title: '11번가' }, { title: '나무위키' }, { title: 'apple' }]);
    expect(groups.map((g) => g.key)).toEqual(['ㄴ', 'ㅌ', 'A', 'G', '#']);
    expect(groups[0].items.map((i) => i.title)).toEqual(['나무위키', '네이버']);
  });
});
