# Third-Party Licenses

싹싹김치 플레이어의 인스톨러 배포물에는 아래 제3자 소프트웨어가 포함됩니다.
본 앱의 소스 코드에는 [싹싹김치 프리웨어 라이선스](LICENSE)가 적용되며, 아래 컴포넌트들은 각자의 라이선스 조건에 따릅니다.
번들 바이너리의 버전 · 주소 · SHA-256 은 각 버전 태그의 `scripts/binaries.lock.json` 에 고정되어 있고, 빌드할 때마다 검증합니다
(v0.3.1: https://github.com/gyqls051-arch/SsakSsak-Player/blob/v0.3.1/scripts/binaries.lock.json).

> **구성 요소별 조건**: 번들된 FFmpeg 는 **LGPLv3**, mpv 는 **GPLv3+** 조건의 실행 파일입니다.
> 싹싹김치 프리웨어 라이선스의 유료 판매 · 재배포 제한은 **앱 자체 코드에만** 적용되며, 이 두 구성 요소에는 적용되지 않습니다.
> mpv 와 FFmpeg 는 각 라이선스가 허용하는 대로 (유료 배포를 포함해) 자유롭게 복제 · 수정 · 재배포할 수 있습니다.

> ⚠️ **대응 소스 상태: 미완료.** 번들된 mpv · FFmpeg 의 소스 리비전을 특정해 모아 두었지만 **아직 공개하지 않았습니다.**
> 아래 링크만으로는 완전한 소스를 받을 수 없습니다. 남은 일은 [오너 결정 항목](#오너-결정-항목--대응-소스-미완료)에 적었습니다.
> 이 항목이 끝나기 전에는 새 설치 파일을 공개하지 않습니다.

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
- **확인된 소스** (실행 파일에 적힌 버전 또는 빌드 기록으로 리비전을 특정한 것):
  - mpv: https://github.com/mpv-player/mpv/tree/b0841e8c4d156b8403dc1876c4cbd9011eb583f3
  - 빌드 스크립트: https://github.com/mpv-player/mpv/blob/b0841e8c4d156b8403dc1876c4cbd9011eb583f3/ci/build-mingw64-full.sh
    (같은 폴더의 `build-common.sh` 포함)
  - 정적 포함 FFmpeg (`git-2026-11-04-baa68e6`): https://github.com/FFmpeg/FFmpeg/tree/baa68e68b34e2de912eb7e94342cebd2545f05ed
  - 정적 포함 libplacebo (`v7.387.0`): https://github.com/haasn/libplacebo/tree/v7.387.0
  - 정적 포함 LuaJIT (`2.1.1793383622`): https://github.com/LuaJIT/LuaJIT/tree/ea9eb7edb5eac4a9d175d74523db34fac0fa5180
  - 정적 포함 uchardet (`v0.0.8`, 빌드 스크립트가 태그를 고정): https://gitlab.freedesktop.org/uchardet/uchardet/-/tree/v0.0.8
- **빌드 기록과 대조해 특정한 소스** (근거는 [대응 소스 조사](docs/대응-소스-조사.md)):
  - libsixel: https://github.com/saitoha/libsixel/tree/f0b705a365563c56f977afaca73997ca68669c62
  - libarchive: https://github.com/libarchive/libarchive/tree/2774b74cb7269c9b5fa89e7d876b11d5a729c421
  - subrandr: https://github.com/afishhh/subrandr/tree/a41311bb5e382abcc47ef141e2ea1098d22a8d58
  - mujs: https://github.com/ArtifexSoftware/mujs/tree/1.3.8 (meson wrap 1.3.8-1)
  - 빌드 이미지의 정적 라이브러리(libx264 · libx265 · libass · libbluray · libdvdread · libdvdnav · rubberband 등)와 패치:
    https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/c63bb308a1de656b425c132a8102f8fd5389afc5
    (이미지는 더 이상 받을 수 없어, 실행 파일에 적힌 라이브러리 버전으로 특정한 간접 확인)
- **사용 방식**:
  - `mpv.exe`는 별도 프로세스로 실행되며, `node-mpv` 라이브러리가 JSON IPC로 통신
  - 본 앱과 mpv는 동적/정적 링크 관계가 아니며, 표준 IPC 인터페이스로만 통신
- **사용자 권리**: 번들된 `mpv.exe`를 다른 호환 빌드로 교체할 수 있습니다. 설치 폴더의 `resources/bin/mpv.exe` 를 덮어쓰면 됩니다 (앱은 실행할 때 해시를 검사하지 않습니다).

---

## 2. FFmpeg (트랜스코드 + 메타데이터) — LGPL

- **라이선스**: **LGPLv3** (`--enable-version3`, `--enable-gpl` 없음 — win64-lgpl-shared 빌드). `--enable-nonfree` 없음 → 재배포 가능, `--disable-libfdk-aac` 확인.
- **출처**: https://ffmpeg.org/
- **소스 코드**: https://github.com/FFmpeg/FFmpeg
- **빌드 제공처**: FFmpeg-Builds (구 BtbN/FFmpeg-Builds) — https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-30-12-45
- **번들 버전 (정확)**: `n9.1-7-gb19b76de55` (2026-11-30 빌드)
- **배포 파일**: `ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip`
- **SHA-256**: `6a8af335105d39a89a4314b03d913e5e2d37a54301ba3c88e9d4a02b04fdced7` (릴리스의 `checksums.sha256` 과 일치)
- **확인된 소스**:
  - FFmpeg: https://github.com/FFmpeg/FFmpeg/tree/b19b76de5528db185d0887a931957afbb16d3194
  - 빌드 스크립트 · 패치: https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/autobuild-2026-11-30-12-45
- **DLL 안에 정적으로 들어간 라이브러리** (libass · libbluray · libplacebo · gmp · libssh 등): 위 빌드 스크립트의 `scripts.d/` 가
  가져오는 원본을 모두 모았습니다. 아직 공개하지 않았고, 모은 소스로 다시 빌드해 보지는 않았습니다.
- **사용 방식**:
  - `ffmpeg.exe`, `ffprobe.exe`는 `child_process.spawn`으로 별도 프로세스 호출
  - 본 앱과 FFmpeg는 파일 시스템 + stdin/stdout으로만 통신
- **LGPL 고지**: `resources/bin/LICENSE.txt` (LGPLv3 전문) + `resources/bin/LICENSE.GPLv3.txt` (LGPLv3 가 인용하는 GPLv3 전문) — 인스톨러에도 함께 포함
- **사용자 권리**: 번들된 `ffmpeg.exe` / `ffprobe.exe`를 다른 호환 빌드로 교체할 수 있습니다. 설치 폴더의 `resources/bin/` 에 덮어쓰면 됩니다.

### H.264 인코더 참고

LGPL 빌드에는 libx264(GPL)가 없으므로, 트랜스코드·클립보내기는 하드웨어 인코더
(`h264_nvenc` → `h264_qsv` → `h264_amf` → `h264_mf` → `libopenh264`)를 실인코드 테스트로
자동 선택하며, 시작 직후 실패 시 다음 후보로 자동 재시도합니다 (`electron/transcode.js`).

---

## 3. node-mpv (Node.js ↔ mpv IPC)

- **라이선스**: MIT
- **출처**: https://github.com/j-holub/Node-MPV
- **버전**: `node-mpv 2.0.0-beta.2`

---

## 4. Electron

- **라이선스**: MIT (Electron 자체), 단 번들된 Chromium은 BSD-3-Clause, V8은 BSD-3-Clause, Node.js는 MIT
- **출처**: https://www.electronjs.org/
- **버전**: `electron 45.7.0`

---

## 5. React / React DOM

- **라이선스**: MIT
- **출처**: https://react.dev/
- **버전**: `react 18.3.1`

---

## 6. Zustand (상태관리)

- **라이선스**: MIT
- **출처**: https://github.com/pmndrs/zustand
- **버전**: `zustand 4.5.7`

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

## 10. Pretendard (화면 글꼴)

- **라이선스**: SIL Open Font License 1.1
- **저작권**: Copyright (c) 2021, Kil Hyung-jin
- **출처**: https://github.com/orioncactus/pretendard
- **버전**: 1.3.9 (Variable, 원본 그대로 앱에 포함)
- 라이선스 전문은 설치 폴더의 `resources/brand/Pretendard-OFL.txt` 에 함께 담습니다.

---

## Chromium 라이선스 통지

Electron에 번들된 Chromium은 다음 라이선스를 따릅니다:
- Chromium 자체: BSD-3-Clause
- V8 JavaScript 엔진: BSD-3-Clause
- 그 외 서드파티 컴포넌트: https://chromium.googlesource.com/chromium/src/+/master/LICENSE

---

## GPL / LGPL 구성 요소 배포 조건

### 앱과 mpv · FFmpeg 의 관계 (사실)

- 앱은 `mpv.exe` · `ffmpeg.exe` · `ffprobe.exe` 를 **원본 그대로의 별도 실행 파일**로 담고, 별도 프로세스로 실행합니다.
- mpv 와는 공개된 JSON IPC 로, FFmpeg 와는 명령행 · 파일 · 표준 출력으로만 주고받습니다. libmpv 나 FFmpeg DLL 을 앱에 링크하지 않습니다.
- 세 실행 파일은 앱 없이도 명령행에서 그대로 쓸 수 있고, 앱 쪽도 다른 호환 빌드로 바꿔 쓸 수 있습니다.

이 구조는 GPLv3 §5 의 '집합물(aggregate)'로 보는 해석의 근거가 됩니다. 다만 별도 프로세스라는 사실만으로 앱 코드의
공개 의무 유무가 확정되지는 않으며, **최종 법률 판단은 받지 않았습니다.**

### 배포자가 지켜야 하는 것

| 조건 | 근거 | 상태 |
|---|---|---|
| 라이선스 전문 동봉 | GPLv3 §4 · LGPLv3 §4(b) | 설치 폴더 `resources/bin/` 에 포함 |
| 구성 요소 · 버전 · 해시 고지 | GPLv3 §4 · LGPLv3 §4(a) | 이 문서 |
| 실행 파일을 받는 곳에서 **완전한 대응 소스를 추가 비용 없이 같은 방식으로** 받게 하고, 실행 파일을 제공하는 동안 유지 | GPLv3 §6(d) | **미완료** |

- 대응 소스는 배포자가 직접 올리거나 다른 서버에 둘 수 있지만, 어느 쪽이든 계속 받을 수 있게 할 책임은 배포자에게 있습니다.
- GitHub 가 자동으로 붙이는 "Source code" 압축 파일에는 이 앱의 저장소만 들어 있습니다. mpv · FFmpeg 의 대응 소스가 **아닙니다**.

### 오너 결정 항목 — 대응 소스 (미완료)

코드와 문서만으로는 끝낼 수 없어 배포 책임자가 정해야 하는 일입니다. **끝나기 전에는 새 설치 파일을 공개하지 않습니다.**

1. **바이너리를 어떻게 할지** — 아래 중 하나
   - (가) 지금 바이너리를 유지하고, 모아 둔 소스를 공개한다. **(추천 — 비교는 [대응 소스 조사](docs/대응-소스-조사.md))**
   - (나) 모든 소스의 리비전을 고정해 직접 빌드한다. 무엇이 들어갔는지 확실히 알 수 있다.
   - (다) 대응 소스를 함께 제공하는 다른 빌드로 바꾼다.
2. **소스 묶음을 어디에 둘지** — mpv · FFmpeg, 정적으로 포함된 라이브러리, 패치, 빌드 스크립트를 모은 압축 파일을
   GitHub 릴리스나 `ssakkimchi.com` 에 올리고, 설치 파일 다운로드 바로 옆에 링크한다.
3. **법률 확인** — 앱(프리웨어)과 mpv(GPLv3+)를 한 설치 파일에 담는 구성이 집합물에 해당하는지.

끝나면 `scripts/binaries.lock.json` 의 `correspondingSource` 를 `complete` 와 실제 주소로 바꾸고, 이 절과 위의 '미완료' 표시를 함께 고칩니다
(`npm test` 가 두 파일의 일치를 검사합니다). 그때까지 릴리스 워크플로는 초안 맨 위에 '게시하지 마세요'를 넣습니다.

### 소스 요청

위 조건을 대신하는 것이 아니라 추가 편의입니다. 확인된 소스나 빌드 방법이 필요하면
[Issues](https://github.com/gyqls051-arch/SsakSsak-Player/issues/new)로 요청해 주세요. 배포자가 가지고 있는 자료를 무상으로 보내 드립니다.

---

## 라이선스 관련 문의

라이선스 의무 위반으로 보이는 부분이 있으면 [Issues](https://github.com/gyqls051-arch/SsakSsak-Player/issues/new)로 알려주세요.
