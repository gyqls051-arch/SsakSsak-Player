# 설치본 제거 · 업데이트 때 앱이 설치한 파일만 지운다.
#
# electron-builder 의 기본 동작은 설치 폴더를 통째로(RMDir /r $INSTDIR) 지우므로, 사용자가 그 안에
# 넣어 둔 영상 · 메모 · 다른 프로그램까지 사라진다. 여기서는 실제로 포장한 파일의 이름만 지우고,
# 폴더는 비어 있을 때만 지운다.
#
# 파일 목록은 포장할 때마다 scripts/nsis-app-files.js 가 만든다 (scripts/build-hooks.js 의 afterPack).
# 목록이 없으면 아래 !include 가 실패해 설치본 자체가 만들어지지 않는다.

!include "$%SSAKSSAK_APP_FILES_NSH%"

# $R0: "0" 이면 정상, 아니면 옮기지 못한 파일.
!macro ssakStashFile FILE
  ${if} $R0 == "0"
  ${andIf} ${FileExists} "$INSTDIR\${FILE}"
  ${andIfNot} ${FileExists} "$INSTDIR\${FILE}\*.*"
    ClearErrors
    Rename "$INSTDIR\${FILE}" "$PLUGINSDIR\old-install\${FILE}"
    ${if} ${Errors}
      StrCpy $R0 "$INSTDIR\${FILE}"
    ${endif}
  ${endif}
!macroend

# 되돌릴 자리에 파일이 있으면 Rename 이 실패하므로 덮어쓰지 않는다.
!macro ssakRestoreFile FILE
  ${if} ${FileExists} "$PLUGINSDIR\old-install\${FILE}"
    Rename "$PLUGINSDIR\old-install\${FILE}" "$INSTDIR\${FILE}"
  ${endif}
!macroend

# 정션 · 링크로 연결된 폴더를 거치면 설치 폴더 밖의 파일을 지우게 되므로 아무것도 건드리기 전에 멈춘다.
# 0x0400 = FILE_ATTRIBUTE_REPARSE_POINT. 폴더가 없으면 -1 이다.
!macro ssakRejectReparse DIR
  StrCpy $0 "${DIR}"
  System::Call 'kernel32::GetFileAttributesW(t r0)i.r1'
  ${if} $1 <> -1
    IntOp $1 $1 & 0x0400
    ${if} $1 <> 0
      DetailPrint "Linked folder, aborting: $0"
      MessageBox MB_OK|MB_ICONSTOP "다른 폴더로 연결된 폴더(정션 · 링크)가 있어 아무것도 지우지 않고 멈췄습니다. 연결을 직접 확인해 정리한 뒤 다시 실행하세요.$\r$\n$\r$\n$0" /SD IDOK
      Abort `Linked folder: "$0".`
    ${endif}
  ${endif}
!macroend

!macro customRemoveFiles
  # 작업 폴더가 $INSTDIR 이면 빈 폴더도 지워지지 않는다.
  SetOutPath $TEMP
  !insertmacro ssakCheckAppDirs

  ${if} ${isUpdated}
    # 업데이트: 하나라도 사용 중이면 옮긴 파일을 모두 되돌리고 멈춘다 (기본 동작과 같은 보장).
    InitPluginsDir
    CreateDirectory "$PLUGINSDIR\old-install"
    StrCpy $R0 "0"
    !insertmacro ssakStashAppFiles
    ${if} $R0 != "0"
      DetailPrint "File is busy, aborting: $R0"
      !insertmacro ssakRestoreAppFiles
      Abort `Can't replace "$R0".`
    ${endif}
  ${endif}

  !insertmacro ssakDeleteAppFiles
  !insertmacro ssakRemoveEmptyDirs
  ClearErrors
!macroend

# productName 은 기존 설치 폴더 · 설정 폴더 · 실행 파일 이름을 유지하기 위해 그대로 두고,
# 설치/제거 화면에 보이는 이름만 새 이름(싹싹플레이어)으로 덮어쓴다.
!macro customHeader
  Name "싹싹플레이어" "싹싹플레이어"
  BrandingText "싹싹플레이어 ${VERSION}"
!macroend

# 바로가기(.lnk)가 실제로 EXPECTED_EXE 를 가리킬 때만 OUT_FLAG 에 "1" 을 넣는다.
# 읽을 수 없거나 다른 대상을 가리키면 "0" 으로 남겨 건드리지 않는다.
!macro ssakMatchShortcutTarget LINK EXPECTED_EXE OUT_FLAG
  StrCpy ${OUT_FLAG} "0"
  ${if} ${FileExists} "${LINK}"
  ${andIfNot} ${FileExists} "${LINK}\*.*"
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6

    StrCpy $0 ""
    StrCpy $1 0
    StrCpy $2 0
    StrCpy $4 "${LINK}"
    System::Call 'ole32::CoInitialize(p 0)i.r6'
    System::Call 'ole32::CoCreateInstance(g "{00021401-0000-0000-C000-000000000046}", p 0, i 1, g "{000214F9-0000-0000-C000-000000000046}", *p.r1)i.r3'
    ${if} $3 == 0
    ${andIf} $1 != 0
      System::Call '$1->0(g "{0000010b-0000-0000-C000-000000000046}", *p.r2)i.r3'
      ${if} $3 == 0
      ${andIf} $2 != 0
        System::Call '$2->5(w r4, i 0)i.r3'
        ${if} $3 == 0
          System::Call '$1->3(w.r0, i ${NSIS_MAX_STRLEN}, p 0, i 0)i.r3'
          ${if} $3 != 0
            StrCpy $0 ""
          ${endif}
        ${endif}
        System::Call '$2->2()'
      ${endif}
      System::Call '$1->2()'
    ${endif}
    ${if} $6 == 0
    ${orIf} $6 == 1
      System::Call 'ole32::CoUninitialize()'
    ${endif}

    ${if} $0 != ""
      System::Call 'kernel32::GetFullPathNameW(w r0, i ${NSIS_MAX_STRLEN}, w.r4, p 0)i.r3'
      ${if} $3 > 0
      ${andIf} $3 < ${NSIS_MAX_STRLEN}
        System::Call 'kernel32::GetLongPathNameW(w r4, w.r1, i ${NSIS_MAX_STRLEN})i.r3'
        ${if} $3 > 0
        ${andIf} $3 < ${NSIS_MAX_STRLEN}
          StrCpy $4 $1
        ${endif}
      ${else}
        StrCpy $4 ""
      ${endif}

      StrCpy $1 "${EXPECTED_EXE}"
      System::Call 'kernel32::GetFullPathNameW(w r1, i ${NSIS_MAX_STRLEN}, w.r5, p 0)i.r3'
      ${if} $3 > 0
      ${andIf} $3 < ${NSIS_MAX_STRLEN}
        System::Call 'kernel32::GetLongPathNameW(w r5, w.r2, i ${NSIS_MAX_STRLEN})i.r3'
        ${if} $3 > 0
        ${andIf} $3 < ${NSIS_MAX_STRLEN}
          StrCpy $5 $2
        ${endif}
      ${else}
        StrCpy $5 ""
      ${endif}

      ${if} $4 != ""
      ${andIf} $5 != ""
      ${andIf} $4 == $5
        StrCpy ${OUT_FLAG} "1"
      ${endif}
    ${endif}

    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  ${endif}
!macroend

# 구버전(싹싹김치 플레이어)에서 올릴 때 대상이 우리 실행 파일인 바로가기만 정리해 두 개 남지 않게 한다.
!macro ssakRemoveLegacyShortcut LINK
  Push $R9
  !insertmacro ssakMatchShortcutTarget "${LINK}" "$appExe" $R9
  ${if} $R9 == "1"
    WinShell::UninstShortcut "${LINK}"
    Delete "${LINK}"
    StrCpy $R8 "1"
  ${endif}
  Pop $R9
!macroend

!macro customInstall
  Push $R8
  StrCpy $R8 "0"
  !insertmacro ssakRemoveLegacyShortcut "$DESKTOP\싹싹김치 플레이어.lnk"
  !insertmacro ssakRemoveLegacyShortcut "$SMPROGRAMS\싹싹김치 플레이어.lnk"
  ${if} $R8 == "1"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${endif}
  Pop $R8
!macroend
