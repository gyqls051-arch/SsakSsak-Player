// 버전 · 업데이트 창을 한 번 여는 동안의 상태. 열 때마다 새로 만들어 이전에 읽은 정보가
// 남지 않고, dispose 뒤에 도착한 응답과 오류는 모두 버린다.

export interface UpdateInfo {
  version: string;
  autoUpdate: boolean;
  /** 지난 업데이트를 끝내지 못했을 때만 있다. */
  reinstall?: { version: string; canReinstall: boolean } | null;
  prefs: UpdatePrefs;
}

export type UpdateCheck<Failure> =
  | { state: 'idle' | 'checking' }
  | { state: 'done'; response: UpdateCheckResult }
  | { state: 'failed'; failure: Failure };

export interface UpdateView<Failure> {
  info: UpdateInfo | null;
  infoFailed: boolean;
  prefs: UpdatePrefs | null;
  check: UpdateCheck<Failure>;
  /** 방금 열어서 다시 열지 않았다는 안내가 필요한지. */
  alreadyOpened: boolean;
}

interface Options<Failure> {
  initialCheck?: UpdateCheckResult | null;
  api: {
    info: () => Promise<UpdateInfo>;
    check: () => Promise<UpdateCheckResult>;
    openReleases: () => Promise<boolean>;
    setAutoCheck: (enabled: boolean) => Promise<UpdatePrefs>;
    snooze: (days?: number) => Promise<UpdatePrefs>;
    skipVersion: (version: string | null) => Promise<UpdatePrefs>;
  };
  onChange: (view: UpdateView<Failure>) => void;
  onOpenFailure: (error: unknown) => void;
  describe: (error: unknown) => Failure;
}

export const EMPTY_UPDATE_VIEW: UpdateView<never> = {
  info: null,
  infoFailed: false,
  prefs: null,
  check: { state: 'idle' },
  alreadyOpened: false,
};

export function createUpdateSession<Failure>({ initialCheck = null, api, onChange, onOpenFailure, describe }: Options<Failure>) {
  let alive = true;
  /** 사용자가 설정을 바꿀 때마다 늘어난다. 그 전에 보낸 요청이 들고 온 옛 설정은 쓰지 않는다. */
  let prefsVersion = 0;
  let view: UpdateView<Failure> = {
    ...EMPTY_UPDATE_VIEW,
    prefs: initialCheck?.prefs ?? null,
    check: initialCheck ? { state: 'done', response: initialCheck } : { state: 'idle' },
  };
  const set = (change: Partial<UpdateView<Failure>>) => {
    if (!alive) return;
    view = { ...view, ...change };
    onChange(view);
  };

  const freshPrefs = (askedAt: number, prefs: UpdatePrefs) =>
    askedAt === prefsVersion || !view.prefs ? prefs : view.prefs;
  const changePrefs = async (save: () => Promise<UpdatePrefs>) => {
    prefsVersion += 1;
    const prefs = await save();
    set({ prefs, info: view.info ? { ...view.info, prefs } : view.info });
  };

  return {
    async loadInfo() {
      const askedAt = prefsVersion;
      set({ info: null, infoFailed: false });
      try {
        const info = await api.info();
        const prefs = freshPrefs(askedAt, info.prefs);
        set({ info: { ...info, prefs }, prefs });
      } catch {
        set({ infoFailed: true });
      }
    },
    async runCheck() {
      const askedAt = prefsVersion;
      set({ check: { state: 'checking' } });
      try {
        const response = await api.check();
        set({ check: { state: 'done', response }, prefs: freshPrefs(askedAt, response.prefs) });
      } catch (e) {
        set({ check: { state: 'failed', failure: describe(e) } });
      }
    },
    setAutoCheck: (enabled: boolean) => changePrefs(() => api.setAutoCheck(enabled)),
    snooze: () => changePrefs(() => api.snooze()),
    skipVersion: (version: string | null) => changePrefs(() => api.skipVersion(version)),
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
