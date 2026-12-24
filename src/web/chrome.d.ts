// 크롬 확장 API 중 이 앱이 쓰는 부분만 선언(@types/chrome 없이)
declare namespace chrome {
  namespace tabs {
    interface Tab { id?: number; url?: string }
    function query(info: { active: boolean; currentWindow: boolean }): Promise<Tab[]>;
  }
  namespace scripting {
    interface InjectionResult<T> { result?: T }
    function executeScript<A extends unknown[], R>(details: {
      target: { tabId: number; allFrames?: boolean };
      func: (...args: A) => R;
      args: A;
    }): Promise<InjectionResult<R>[]>;
  }
}
