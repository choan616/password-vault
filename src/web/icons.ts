// 화면에 쓰는 선 아이콘: innerHTML 없이 SVG 요소를 직접 만든다
const NS = 'http://www.w3.org/2000/svg';

type Shape = [tag: 'path' | 'circle' | 'rect', attrs: Record<string, string>];

const SHAPES: Record<string, Shape[]> = {
  copy: [
    ['rect', { x: '5', y: '5', width: '9', height: '10', rx: '1.5' }],
    ['path', { d: 'M4 12 H3.5 A1.5 1.5 0 0 1 2 10.5 V3.5 A1.5 1.5 0 0 1 3.5 2 H9.5 A1.5 1.5 0 0 1 11 3.5 V4' }],
  ],
  home: [['path', { d: 'M3 10 L11 3 L19 10 V19 H13 V13 H9 V19 H3 Z' }]],
  search: [
    ['circle', { cx: '10', cy: '10', r: '6.5' }],
    ['path', { d: 'M15 15 L19 19' }],
  ],
  check: [
    ['path', { d: 'M11 2.5 L18 5.5 V10.5 C18 15 15 18 11 19.5 C7 18 4 15 4 10.5 V5.5 Z' }],
    ['path', { d: 'M8 11 L10.2 13.2 L14.5 8.8' }],
  ],
  settings: [
    ['path', { d: 'M4 6 H18 M4 11 H18 M4 16 H18' }],
    ['circle', { cx: '8', cy: '6', r: '2', class: 'knob' }],
    ['circle', { cx: '14', cy: '11', r: '2', class: 'knob' }],
    ['circle', { cx: '9', cy: '16', r: '2', class: 'knob' }],
  ],
};

export type IconName = keyof typeof SHAPES;

export function icon(name: IconName, size: number): SVGSVGElement {
  const box = name === 'copy' ? 18 : 22;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', `0 0 ${box} ${box}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  for (const [tag, attrs] of SHAPES[name]) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}
