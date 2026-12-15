// 버전 · 업데이트 창을 한 번 여는 동안의 상태. 열 때마다 새로 만들어 이전에 읽은 정보가
// 남지 않고, dispose 뒤에 도착한 응답과 오류는 모두 버린다.

export interface UpdateInfo {
  version: string;
  autoUpdate: boolean;
}

export type UpdateCheck<Failure> =
  | { state: 'idle' | 'checking' }
  | { state: 'done'; latestVersion: string; updateAvailable: boolean }
  | { state: 'failed'; failure: Failure };

export interface UpdateView<Failure> {
  info: UpdateInfo | null;
  infoFailed: boolean;
  check: UpdateCheck<Failure>;
  /** 방금 열어서 다시 열지 않았다는 안내가 필요한지. */
  alreadyOpened: boolean;
}

interface Options<Failure> {
  api: {
    info: () => Promise<UpdateInfo>;
    check: () => Promise<{ latestVersion: string; updateAvailable: boolean }>;
    openReleases: () => Promise<boolean>;
  };
  onChange: (view: UpdateView<Failure>) => void;
  onOpenFailure: (error: unknown) => void;
  describe: (error: unknown) => Failure;
}

export const EMPTY_UPDATE_VIEW: UpdateView<never> = {
  info: null,
  infoFailed: false,
  check: { state: 'idle' },
  alreadyOpened: false,
};

export function createUpdateSession<Failure>({ api, onChange, onOpenFailure, describe }: Options<Failure>) {
  let alive = true;
  let view: UpdateView<Failure> = EMPTY_UPDATE_VIEW;
  const set = (change: Partial<UpdateView<Failure>>) => {
    if (!alive) return;
    view = { ...view, ...change };
    onChange(view);
  };

  return {
    async loadInfo() {
      set({ info: null, infoFailed: false });
      try {
        set({ info: await api.info() });
      } catch {
        set({ infoFailed: true });
      }
    },
    async runCheck() {
      set({ check: { state: 'checking' } });
      try {
        set({ check: { state: 'done', ...(await api.check()) } });
      } catch (e) {
        set({ check: { state: 'failed', failure: describe(e) } });
      }
    },
    async openReleases() {
      set({ alreadyOpened: false });
      try {
        set({ alreadyOpened: !(await api.openReleases()) });
      } catch (e) {
        if (alive) onOpenFailure(e);
      }
    },
    dispose() {
      alive = false;
    },
  };
}
