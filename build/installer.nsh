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

!macro customRemoveFiles
  # 작업 폴더가 $INSTDIR 이면 빈 폴더도 지워지지 않는다.
  SetOutPath $TEMP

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
