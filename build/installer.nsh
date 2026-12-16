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

# 구버전(싹싹김치 플레이어)에서 올릴 때 새 이름(싹싹플레이어)과 바로가기가 두 개 남지 않게 정리한다.
!macro customInstall
  ${if} ${FileExists} "$DESKTOP\싹싹김치 플레이어.lnk"
    WinShell::UninstShortcut "$DESKTOP\싹싹김치 플레이어.lnk"
    Delete "$DESKTOP\싹싹김치 플레이어.lnk"
  ${endif}
  ${if} ${FileExists} "$SMPROGRAMS\싹싹김치 플레이어.lnk"
    WinShell::UninstShortcut "$SMPROGRAMS\싹싹김치 플레이어.lnk"
    Delete "$SMPROGRAMS\싹싹김치 플레이어.lnk"
  ${endif}
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend
