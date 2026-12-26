// 항목 제목을 첫 글자(한글 초성·영문 대문자·기타 #) 묶음으로 나누는 함수
const CHOSEONG = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
// 된소리는 예사소리 묶음에 넣어 묶음 수를 줄인다.
const BASE: Record<string, string> = { ㄲ: 'ㄱ', ㄸ: 'ㄷ', ㅃ: 'ㅂ', ㅆ: 'ㅅ', ㅉ: 'ㅈ' };
const KO_ORDER = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

export function initialOf(title: string): string {
  const ch = title.trim().charAt(0);
  if (!ch) return '#';
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const c = CHOSEONG[Math.floor((code - 0xac00) / 588)];
    return BASE[c] ?? c;
  }
  if (KO_ORDER.includes(ch)) return ch;
  if (BASE[ch]) return BASE[ch];
  const up = ch.toUpperCase();
  return up >= 'A' && up <= 'Z' ? up : '#';
}

function rank(key: string): number {
  const ko = KO_ORDER.indexOf(key);
  if (ko >= 0) return ko;
  if (key === '#') return 100;
  return 50 + key.charCodeAt(0) - 65;
}

// 한글 묶음 → 영문 A–Z → 기타(#) 순서로, 묶음 안은 가나다순.
export function groupByInitial<T extends { title: string }>(items: T[]): { key: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = initialOf(item.title);
    map.set(key, [...(map.get(key) ?? []), item]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, list]) => ({ key, items: list.sort((x, y) => x.title.localeCompare(y.title, 'ko')) }));
}
