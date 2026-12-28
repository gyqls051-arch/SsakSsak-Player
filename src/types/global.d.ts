export {};

declare global {
  interface MpvStatus {
    loadId: number;
    filename: string | null;
    /** 크기와 표본으로 만든 후보 식별값. 아직 읽는 중이거나 못 읽었으면 null. */
    videoId: string | null;
    /** 파일의 수정 시각(ms). 같은 경로의 파일이 바뀌었는지 볼 때 쓴다. */
    videoStamp: number | null;
    duration: number;
    position: number;
    paused: boolean;
    speed: number;
    volume: number;
    muted: boolean;
    eofReached: boolean;
    loading: boolean;
    error: string | null;
  }

  interface CaptureResult {
    path: string;
    videoPath: string;
    videoId: string | null;
    stamp: number | null;
    time: number;
    frame: number | null;
  }

  interface UpdatePrefs {
    auto_check_enabled: boolean;
    snooze_until: number | null;
    skipped_version: string | null;
  }

  interface UpdateDecision {
    kind: 'killswitch' | 'force_update' | 'new_version' | 'uptodate' | 'error' | 'manual_update';
    message: string;
    latest: string;
    download_url: string;
    release_notes: string;
    release_tag: string;
    sha256: string;
    reason: string;
    manual_url: string;
    required: boolean;
  }

  interface UpdateCheckResult {
    result: UpdateDecision;
    show: boolean;
    prefs: UpdatePrefs;
  }

  interface UpdateActionResult {
    ok: boolean;
    version?: string;
    code?: string;
    message?: string;
    fallback?: boolean;
    canReinstall?: boolean;
  }

  interface UpdateOutcome {
    kind: 'done' | 'unfinished';
    version: string;
    canReinstall?: boolean;
  }

  interface UpdateAutoCheckResult {
    checked: boolean;
    result: UpdateDecision | null;
    show: boolean;
    prefs: UpdatePrefs;
  }

  interface SavedFile {
    path: string;
    /** 작업하는 사이 같은 이름의 파일이 생겨 다른 이름으로 저장했으면 true. */
    renamed: boolean;
    /** 교체하려던 이전 파일을 제자리로 돌려놓지 못했을 때, 그 파일이 지금 있는 위치. */
    backup?: string;
  }

  interface TranscodePreset {
    key: string;
    label: string;
    ext: string;
    description: string;
    needsDuration: boolean;
    needsInputBitrate: boolean;
  }

  interface TranscodeStartParams {
    input: string;
    output: string;
    presetKey: string;
    duration?: number;
    inputBitrate?: number;
  }

  interface ExitPrompt {
    /** 물을 때마다 바뀌는 번호. */
    promptId: number;
    /** 종료하면 중단되는 변환 · 내보내기가 있는지. */
    working: boolean;
  }

  interface TranscodeProgress {
    jobId: string;
    seconds: number;
    ratio: number;
    /** 최종 파일을 저장하는 중. 이때부터는 취소할 수 없다. */
    committing?: boolean;
    /** 목표보다 커서 다시 변환을 시작할 때 한 번 온다. 화면에 보여 줄 안내. */
    retry?: string;
  }

  interface FfprobeStream {
    index: number;
    codec_name?: string;
    codec_long_name?: string;
    codec_type?: 'video' | 'audio' | 'subtitle' | string;
    width?: number;
    height?: number;
    pix_fmt?: string;
    color_space?: string;
    color_primaries?: string;
    color_transfer?: string;
    r_frame_rate?: string;
    avg_frame_rate?: string;
    bit_rate?: string;
    sample_rate?: string;
    channels?: number;
    channel_layout?: string;
    duration?: string;
    tags?: Record<string, string>;
  }

  interface FfprobeFormat {
    filename?: string;
    nb_streams?: number;
    format_name?: string;
    format_long_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
    tags?: Record<string, string>;
  }

  interface FfprobeInfo {
    streams: FfprobeStream[];
    format: FfprobeFormat;
  }

  interface OffcutAPI {
    openVideoDialog: (opts?: { secret: boolean }) => Promise<string | null>;
    openSubtitle: (opts?: { secret: boolean }) => Promise<string | null>;
    openFolder: (opts?: { secret: boolean }) => Promise<{ folder: string; files: string[] } | null>;
    /** 폴더에 지금 있는 영상. 폴더를 읽을 수 없으면 null. */
    scanPlaylist: (folder: string) => Promise<string[] | null>;
    /** 재생 중인 영상이 예전 기록을 남긴 파일과 끝까지 같은 내용인지. */
    compareMedia: (previous: { path: string; videoId: string | null; stamp: number | null }) => Promise<'same' | 'different' | 'missing' | 'unknown'>;
    chooseDirectory: (defaultPath?: string) => Promise<string | null>;
    saveFileDialog: (opts?: {
      title?: string;
      defaultPath?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    }) => Promise<string | null>;
    mpv: {
      open: (filePath: string) => Promise<{ loadId: number; stale: boolean }>;
      identity: (loadId: number) => Promise<{ videoId: string; stamp: number } | null>;
      command: (cmd: string, ...args: unknown[]) => Promise<unknown>;
      getTracks: () => Promise<
        Array<{
          id: number;
          type: string;
          title: string;
          lang: string;
          codec: string;
          selected: boolean;
          external: boolean;
        }>
      >;
      setProperty: (name: string, value: unknown) => Promise<unknown>;
      setABLoop: (inPoint: number | null, outPoint: number | null) => Promise<void>;
      getProperty: (name: string) => Promise<unknown>;
      onStatus: (handler: (status: MpvStatus) => void) => () => void;
    };
    capture: {
      now: (opts?: { format?: 'png' | 'jpg' }) => Promise<CaptureResult>;
      copyCurrent: () => Promise<{ ok: boolean }>;
      copyFile: (path: string) => Promise<{ ok: boolean }>;
      readDataUrl: (path: string) => Promise<string>;
      startDrag: (path: string) => Promise<void>;
      saveImage: (dataUrl: string, outPath: string) => Promise<SavedFile>;
      getDir: () => Promise<string>;
      setDir: (dir: string) => Promise<string | null>;
      reveal: (path: string) => Promise<unknown>;
    };
    ffprobe: {
      info: (filePath: string) => Promise<FfprobeInfo>;
    };
    transcode: {
      presets: () => Promise<TranscodePreset[]>;
      start: (
        params: TranscodeStartParams,
      ) => Promise<
        | { jobId: string; output: string; renamed: boolean; backup?: string; warning?: string }
        | { cancelled: true }
      >;
      /** 취소가 받아들여졌으면 true. 이미 저장 중이거나 끝났으면 false. */
      cancel: () => Promise<boolean>;
      onProgress: (handler: (data: TranscodeProgress) => void) => () => void;
    };
    video: {
      setBounds: (bounds: { x: number; y: number; width: number; height: number }) => Promise<void>;
      hide: () => Promise<void>;
      setOverlayActive: (active: boolean) => Promise<void>;
    };
    window: {
      toggleFullscreen: () => Promise<boolean>;
      isFullscreen: () => Promise<boolean>;
      /** 제어판의 마우스 더블클릭 시간(ms). */
      getDoubleClickTime: () => Promise<number>;
      setAlwaysOnTop: (flag: boolean) => Promise<boolean>;
      /** 창 단추와 창 바탕을 밝은 시작 화면 / 어두운 재생 화면에 맞춘다. */
      setTheme: (theme: 'light' | 'dark') => Promise<void>;
      onFullscreenChange: (handler: (value: boolean) => void) => () => void;
    };
    menu: {
      showVideo: (ctx: { paused: boolean; canExtract: boolean; encoding?: string }) => Promise<void>;
      showSubtitle: (ctx: { encoding?: string }) => Promise<void>;
      onAction: (handler: (action: string) => void) => () => void;
    };
    markers: {
      exportXmp: (params: {
        videoPath: string;
        captures: Array<{ time: number; name?: string }>;
        fps: number;
      }) => Promise<string | null>;
    };
    notes: {
      exportText: (content: string, outPath: string) => Promise<SavedFile>;
    };
    clip: {
      extract: (params: {
        input: string;
        output: string;
        start: number;
        end: number;
      }) => Promise<SavedFile>;
      export: (params: {
        input: string;
        output: string;
        start: number;
        end: number;
      }) => Promise<SavedFile>;
      gif: (params: {
        input: string;
        output: string;
        start: number;
        end: number;
        fps?: number;
        width?: number;
      }) => Promise<SavedFile>;
    };
    preview: {
      thumbnail: (params: { input: string; time: number; width?: number }) => Promise<string>;
      waveform: (params: {
        input: string;
        width?: number;
        height?: number;
        rgb?: string;
      }) => Promise<string>;
      overlayShow: (params: {
        dataUrl: string;
        label: string;
        centerX: number;
        bottomY: number;
      }) => Promise<void>;
      overlayHide: () => Promise<void>;
    };
    shell: {
      openPath: (path: string) => Promise<string>;
      openExternal: (url: string) => Promise<boolean>;
    };
    report: {
      send: (request: { title?: string; detail?: string }) => Promise<'opened' | 'skipped' | 'copied' | 'failed'>;
    };
    updates: {
      info: () => Promise<{ version: string; autoUpdate: boolean; reinstall: { version: string; canReinstall: boolean } | null; prefs: UpdatePrefs }>;
      check: () => Promise<UpdateCheckResult>;
      autoCheck: () => Promise<UpdateAutoCheckResult>;
      setAutoCheck: (enabled: boolean) => Promise<UpdatePrefs>;
      snooze: (days?: number) => Promise<UpdatePrefs>;
      skipVersion: (version: string | null) => Promise<UpdatePrefs>;
      clearSuppression: () => Promise<UpdatePrefs>;
      openReleases: () => Promise<boolean>;
      /** 앱 안 업데이트. 성공하면 앱이 곧 끝난다. fallback 이면 릴리스 페이지로 안내한다. */
      updateNow: (expected?: string) => Promise<UpdateActionResult>;
      reinstall: () => Promise<UpdateActionResult>;
      onProgress: (handler: (payload: { percent: number; version: string }) => void) => () => void;
      onOutcome: (handler: (outcome: UpdateOutcome) => void) => () => void;
    };
    app: {
      /** 세 응답 모두 지금 묻고 있는 promptId 일 때만 받아들여진다. */
      confirmQuit: (promptId: number) => Promise<void>;
      cancelQuit: (promptId: number) => Promise<void>;
      quitPromptShown: (promptId: number) => Promise<void>;
      onExitAd: (handler: (info: ExitPrompt) => void) => () => void;
      rendererReady: () => Promise<void>;
      onOpenFile: (handler: (path: string) => void) => () => void;
      /** 탐색기 등에서 넘어온 파일을 열지 못한 이유. */
      onOpenFailure: (handler: (message: string) => void) => () => void;
    };
    files: {
      pathForFile: (file: File) => string | null;
    };
  }

  interface Window {
    offcut: OffcutAPI;
  }
}
