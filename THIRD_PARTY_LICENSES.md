# Third-Party Licenses

싹싹김치 플레이어의 인스톨러 배포물에는 아래 제3자 소프트웨어가 포함됩니다.
본 앱의 소스 코드에는 [싹싹김치 프리웨어 라이선스](LICENSE)가 적용되며, 아래 컴포넌트들은 각자의 라이선스 조건에 따릅니다.
번들 바이너리의 버전 · 주소 · SHA-256 은 [`scripts/binaries.lock.json`](scripts/binaries.lock.json)에 고정되어 있고, 빌드할 때마다 검증합니다.

> **중요**: 번들된 ffmpeg는 **LGPLv3** 빌드, mpv는 **GPLv3+ 조건의 빌드**입니다.
> 이들을 함께 담은 인스톨러(`SsakSsak-Player-Setup.exe`)의 GPL 컴포넌트(mpv) 부분은
> 보수적으로 **GPL 의무를 따른다**고 명시합니다.
> 본 앱 자체 코드는 싹싹김치 프리웨어 라이선스이며, mpv·ffmpeg를 **별도 프로세스로 호출(단순 집합 / mere aggregation)** 하므로
> 본 앱 소스 공개 의무는 전염되지 않습니다. 의무 이행 방법은 아래 [GPL 의무 사항 충족 안내](#gpl-의무-사항-충족-안내) 참고.

---

## 1. mpv (영상 재생 엔진) ⚠️ GPL

- **라이선스**: mpv 소스는 **GPLv2+**. 번들된 실행 파일은 `--enable-gpl --enable-version3` 로 빌드한 FFmpeg 를 정적으로 포함하므로 **GPLv3+** 조건을 따릅니다.
- **라이선스 전문**: `resources/bin/LICENSE.GPLv3.txt` — 인스톨러에도 함께 포함
- **출처**: https://mpv.io/
- **소스 코드**: https://github.com/mpv-player/mpv
- **빌드 제공처**: mpv 공식 릴리스 — https://github.com/mpv-player/mpv/releases/tag/v0.42.0
- **번들 버전 (정확)**: `mpv v0.42.0` (2026-11-05 빌드)
- **배포 파일**: `mpv-v0.42.0-x86_64-w64-mingw32-full.zip`
- **SHA-256**: `c7d4ff6a67dd33659f71d81efa56335fea2213c7522fd67235f3abf0d9ea1dbd` (공식 릴리스가 공개한 digest 와 일치)
- **대응 소스 (corresponding source)**:
  - mpv: https://github.com/mpv-player/mpv/tree/b0841e8c4d156b8403dc1876c4cbd9011eb583f3
  - mpv 내장 FFmpeg (`git-2026-11-04-baa68e6`): https://github.com/FFmpeg/FFmpeg/tree/baa68e68b34e2de912eb7e94342cebd2545f05ed
  - mpv 내장 libplacebo (`v7.387.0`): https://github.com/haasn/libplacebo/tree/v7.387.0
  - 빌드 스크립트: 위 mpv 커밋의 `ci/build-mingw64-full.sh`, 빌드 이미지 https://github.com/FFmpeg-Builds/FFmpeg-Builds (win64-gpl)
- **사용 방식**:
  - `mpv.exe`는 별도 프로세스로 실행되며, `node-mpv` 라이브러리가 JSON IPC로 통신
  - 본 앱과 mpv는 동적/정적 링크 관계가 아니며, 표준 IPC 인터페이스로만 통신
- **사용자 권리**: 번들된 `mpv.exe`를 다른 호환 GPL 빌드로 교체 가능. 설치 폴더 내 `resources/bin/mpv.exe` 덮어쓰기.

---

## 2. FFmpeg (트랜스코드 + 메타데이터) — LGPL

- **라이선스**: **LGPLv3** (`--enable-version3`, `--enable-gpl` 없음 — win64-lgpl-shared 빌드). `--enable-nonfree` 없음 → 재배포 가능, `--disable-libfdk-aac` 확인.
- **출처**: https://ffmpeg.org/
- **소스 코드**: https://github.com/FFmpeg/FFmpeg
- **빌드 제공처**: FFmpeg-Builds (구 BtbN/FFmpeg-Builds) — https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-30-12-45
- **번들 버전 (정확)**: `n9.1-7-gb19b76de55` (2026-11-30 빌드)
- **배포 파일**: `ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip`
- **SHA-256**: `6a8af335105d39a89a4314b03d913e5e2d37a54301ba3c88e9d4a02b04fdced7` (릴리스의 `checksums.sha256` 과 일치)
- **대응 소스 (corresponding source)**:
  - FFmpeg: https://github.com/FFmpeg/FFmpeg/tree/b19b76de5528db185d0887a931957afbb16d3194
  - 빌드 스크립트: https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/autobuild-2026-11-30-12-45
- **사용 방식**:
  - `ffmpeg.exe`, `ffprobe.exe`는 `child_process.spawn`으로 별도 프로세스 호출
  - 본 앱과 FFmpeg는 파일 시스템 + stdin/stdout으로만 통신
- **LGPL 고지**: `resources/bin/LICENSE.txt` (LGPLv3 전문) + `resources/bin/LICENSE.GPLv3.txt` (LGPLv3 가 인용하는 GPLv3 전문) — 인스톨러에도 함께 포함
- **사용자 권리**: 번들된 `ffmpeg.exe` / `ffprobe.exe`를 다른 호환 빌드로 교체 가능 (LGPL §4d의 교체 권리).

### H.264 인코더 참고

LGPL 빌드에는 libx264(GPL)가 없으므로, 트랜스코드·클립보내기는 하드웨어 인코더
(`h264_nvenc` → `h264_qsv` → `h264_amf` → `h264_mf` → `libopenh264`)를 실인코드 테스트로
자동 선택하며, 시작 직후 실패 시 다음 후보로 자동 재시도합니다 (`electron/transcode.js`).

---

## 3. node-mpv (Node.js ↔ mpv IPC)

- **라이선스**: MIT
- **출처**: https://github.com/00SteinsGate00/Node-MPV
- **버전**: ^2.0.0-beta.0

---

## 4. Electron

- **라이선스**: MIT (Electron 자체), 단 번들된 Chromium은 BSD-3-Clause, V8은 BSD-3-Clause, Node.js는 MIT
- **출처**: https://www.electronjs.org/
- **버전**: ^45.7.0

---

## 5. React / React DOM

- **라이선스**: MIT
- **출처**: https://react.dev/
- **버전**: ^18.3.1

---

## 6. Zustand (상태관리)

- **라이선스**: MIT
- **출처**: https://github.com/pmndrs/zustand
- **버전**: ^4.5.5

---

## 7. Tailwind CSS

- **라이선스**: MIT
- **출처**: https://tailwindcss.com/
- **버전**: ^3.4.6

---

## 8. Vite / electron-builder / TypeScript

- 모두 빌드 도구. 산출물에는 NSIS 런타임만 포함.
- Vite (MIT), electron-builder (MIT), TypeScript (Apache-2.0).

---

## 9. NSIS (인스톨러)

- **라이선스**: zlib/libpng
- **출처**: https://nsis.sourceforge.io/
- 자유 재배포 가능.

---

## Chromium 라이선스 통지

Electron에 번들된 Chromium은 다음 라이선스를 따릅니다:
- Chromium 자체: BSD-3-Clause
- V8 JavaScript 엔진: BSD-3-Clause
- 그 외 서드파티 컴포넌트: https://chromium.googlesource.com/chromium/src/+/master/LICENSE

---

## GPL 의무 사항 충족 안내

번들된 mpv·ffmpeg는 별도 실행 파일(별도 프로세스)로 호출되며, 본 앱과 정적/동적 링크 관계가 아닙니다
(단순 집합 / mere aggregation). 따라서 **본 앱의 소스 공개 의무는 발생하지 않습니다.** 다만 GPL 바이너리를
재배포하는 데 따른 아래 의무를 이행합니다.

인스톨러 재배포자는 다음을 함께 제공해야 합니다:

1. **본 문서 (THIRD_PARTY_LICENSES.md)** 및 각 GPL 컴포넌트의 라이선스 전문
2. **mpv 대응 소스**: 위 [1. mpv](#1-mpv-영상-재생-엔진-%EF%B8%8F-gpl)의 커밋 링크
3. **ffmpeg 대응 소스**: 위 [2. FFmpeg](#2-ffmpeg-트랜스코드--메타데이터--lgpl)의 커밋 링크
4. **LICENSE (싹싹김치 프리웨어 라이선스, 본 앱용)**
5. (선택) `SsakSsak-Player-Setup.exe` 또는 동등한 형태의 빌드 산출물

이 모든 정보는 GitHub Releases 페이지에서 함께 제공됩니다.

> 위 "대응 소스" 링크는 **실제 번들된 바이너리와 동일한 커밋**을 가리킵니다 (GPLv3 §6 / GPLv2 §3의
> "corresponding source" 요건). `scripts/binaries.lock.json` 의 버전을 바꾸면 이 문서도 함께
> 갱신해야 하며, `npm test` 가 두 파일의 일치를 검사합니다.

### 서면 제공 오퍼 (Written Offer — GPLv2 §3 / LGPLv3 §4d)

싹싹김치 플레이어 배포자는, 본 인스톨러를 수령한 모든 제3자에게 배포일로부터 **최소 3년간**, 번들된 mpv 및
FFmpeg 바이너리에 **대응하는 완전한 소스 코드**를 (a) 위 공개 저장소 링크를 통해 무상으로, 또는 (b) 요청 시
물리적 매체·전송에 드는 실비 이하의 비용으로 제공합니다. 소스 코드 요청은
[Issues](https://github.com/gyqls051-arch/SsakSsak-Player/issues/new) 또는 배포 페이지에 명시된 연락처로
접수할 수 있습니다.

---

## 라이선스 관련 문의

라이선스 의무 위반으로 보이는 부분이 있으면 [Issues](https://github.com/gyqls051-arch/SsakSsak-Player/issues/new)로 알려주세요.
