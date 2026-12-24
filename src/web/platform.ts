// 웹앱과 크롬 확장에서 다르게 동작하는 부분(지금 탭 주소 읽기, 로그인 칸 채우기)
export const isExtension = location.protocol === 'chrome-extension:';

export interface ActiveTab {
  id: number;
  url: string;
}

export async function getActiveTab(): Promise<ActiveTab | null> {
  if (!isExtension) return null;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) return null;
  return { id: tab.id, url: tab.url };
}

export type FillResult = 'filled' | 'filled-password-only' | 'username-only' | 'no-field';

// 페이지 안에서 실행되는 함수. 바깥 변수를 쓰면 안 되고 인자만 쓴다.
function fillInPage(username: string, password: string): FillResult {
  const visible = (el: HTMLElement) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const setValue = (el: HTMLInputElement, value: string) => {
    // React 같은 프레임워크도 값이 바뀐 걸 알도록 원래 setter로 넣고 이벤트를 보낸다.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const isUserField = (i: HTMLInputElement) =>
    i.autocomplete === 'username' || ['text', 'email', 'tel'].includes(i.type);
  const pw = [...document.querySelectorAll<HTMLInputElement>('input[type=password]')].find(visible);
  if (!pw) {
    // 아이디를 먼저 받고 다음 화면에서 암호를 받는 사이트
    const user = [...document.querySelectorAll<HTMLInputElement>('input')].filter(visible).find(isUserField);
    if (user && username) {
      setValue(user, username);
      user.focus();
      return 'username-only';
    }
    return 'no-field';
  }
  const scope: ParentNode = pw.form ?? document;
  const inputs = [...scope.querySelectorAll<HTMLInputElement>('input')].filter(visible);
  const userField = inputs.slice(0, inputs.indexOf(pw)).reverse().find(isUserField);
  if (username && userField) setValue(userField, username);
  setValue(pw, password);
  pw.focus();
  return userField ? 'filled' : 'filled-password-only';
}

export async function fillTab(tab: ActiveTab, username: string, password: string): Promise<FillResult> {
  // 맨 위 문서에만 넣는다. 다른 출처의 iframe에는 넣지 않는다.
  const [res] = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: false },
    func: fillInPage,
    args: [username, password],
  });
  return res?.result ?? 'no-field';
}
