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
# electron-builder 기본 템플릿이 먼저 Name 을 선언하므로 warning 6029(-WX 오류)를 해당 줄에서만 끈다.
!macro customHeader
  !pragma warning disable 6029
  Name "싹싹플레이어" "싹싹플레이어"
  BrandingText "싹싹플레이어 ${VERSION}"
  !pragma warning default 6029
!macroend

# 파일 연결: electron-builder 의 fileAssociations 는 확장자 기본값을 덮어쓰므로 쓰지 않는다.
# 앱 전용 ProgID(Ssgkimchi.SsakPlayer.<ext>)만 만들고 각 확장자의 OpenWithProgids 에만 등록한다.
!ifndef BUILD_UNINSTALLER
  !ifdef APP_ID
    Var /GLOBAL ssakLegacyVideoFile
  !endif
!endif

# $R0 의 명령 끝이 이 앱 실행 파일을 여는 모양인지 본다. 결과는 $R9("1" 또는 "0").
!macro ssakCommandPointsToApp
  StrCpy $R9 "0"

  # …\싹싹김치 플레이어.exe "%1"
  StrCpy $R1 "\${APP_EXECUTABLE_FILENAME} $\"%1$\""
  StrLen $R2 $R0
  StrLen $R3 $R1
  IntOp $R4 $R2 - $R3
  ${if} $R4 >= 0
    StrCpy $R5 $R0 $R3 $R4
    ${if} $R5 == $R1
      StrCpy $R9 "1"
    ${endif}
  ${endif}

  # …\싹싹김치 플레이어.exe" "%1"
  StrCpy $R1 "\${APP_EXECUTABLE_FILENAME}$\" $\"%1$\""
  StrLen $R3 $R1
  IntOp $R4 $R2 - $R3
  ${if} $R4 >= 0
    StrCpy $R5 $R0 $R3 $R4
    ${if} $R5 == $R1
      StrCpy $R9 "1"
    ${endif}
  ${endif}
!macroend

# 이전 공개판(fileAssociations)이 남긴 generic "Video File" ProgID 를 안전하게 정리한다.
# 다른 프로그램이 쓰는 "Video File" 이면 건드리지 않고, Windows UserChoice 도 건드리지 않는다.
!macro ssakCleanLegacyExt EXT
  ReadRegStr $R6 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${if} $R6 == "Video File"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${endif}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Video File"
!macroend

!macro ssakCleanMarkedLegacyVideoFile
  ${if} $ssakLegacyVideoFile == $installMode
    ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\Video File\shell\open\command" ""
    !insertmacro ssakCommandPointsToApp
    ${if} $R0 == ""
    ${orIf} $R9 == "1"
      !insertmacro ssakCleanLegacyExt "mp4"
      !insertmacro ssakCleanLegacyExt "mkv"
      !insertmacro ssakCleanLegacyExt "mov"
      !insertmacro ssakCleanLegacyExt "avi"
      !insertmacro ssakCleanLegacyExt "webm"
      !insertmacro ssakCleanLegacyExt "m4v"
      !insertmacro ssakCleanLegacyExt "wmv"
      !insertmacro ssakCleanLegacyExt "flv"
      !insertmacro ssakCleanLegacyExt "ts"
      !insertmacro ssakCleanLegacyExt "mts"
      !insertmacro ssakCleanLegacyExt "m2ts"
      !insertmacro ssakCleanLegacyExt "mpg"
      !insertmacro ssakCleanLegacyExt "mpeg"
    ${endif}
    ${if} $R9 == "1"
      DeleteRegKey SHELL_CONTEXT "Software\Classes\Video File"
    ${endif}
  ${endif}
!macroend

# 확장자 기본값은 쓰지 않고 OpenWithProgids 에만 등록한다.
!macro ssakRegisterOpenWith EXT
  WriteRegNone SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Ssgkimchi.SsakPlayer.${EXT}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ssgkimchi.SsakPlayer.${EXT}" "" "동영상 파일"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ssgkimchi.SsakPlayer.${EXT}" "FriendlyAppName" "싹싹플레이어"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ssgkimchi.SsakPlayer.${EXT}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ssgkimchi.SsakPlayer.${EXT}\shell" "" "open"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ssgkimchi.SsakPlayer.${EXT}\shell\open" "" "싹싹플레이어로 열기"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ssgkimchi.SsakPlayer.${EXT}\shell\open\command" "" "$\"$appExe$\" $\"%1$\""
!macroend

!macro ssakUnregisterOpenWith EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Ssgkimchi.SsakPlayer.${EXT}"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Ssgkimchi.SsakPlayer.${EXT}"
!macroend

!macro customInit
  StrCpy $ssakLegacyVideoFile "0"
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\Video File\shell\open\command" ""
  !insertmacro ssakCommandPointsToApp
  ${if} $R9 == "1"
    StrCpy $ssakLegacyVideoFile $installMode
  ${endif}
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
  !insertmacro ssakCleanMarkedLegacyVideoFile

  !insertmacro ssakRegisterOpenWith "mp4"
  !insertmacro ssakRegisterOpenWith "mkv"
  !insertmacro ssakRegisterOpenWith "mov"
  !insertmacro ssakRegisterOpenWith "avi"
  !insertmacro ssakRegisterOpenWith "webm"
  !insertmacro ssakRegisterOpenWith "m4v"
  !insertmacro ssakRegisterOpenWith "wmv"
  !insertmacro ssakRegisterOpenWith "flv"
  !insertmacro ssakRegisterOpenWith "ts"
  !insertmacro ssakRegisterOpenWith "mts"
  !insertmacro ssakRegisterOpenWith "m2ts"
  !insertmacro ssakRegisterOpenWith "mpg"
  !insertmacro ssakRegisterOpenWith "mpeg"

  Push $R8
  StrCpy $R8 "0"
  !insertmacro ssakRemoveLegacyShortcut "$DESKTOP\싹싹김치 플레이어.lnk"
  !insertmacro ssakRemoveLegacyShortcut "$SMPROGRAMS\싹싹김치 플레이어.lnk"
  Pop $R8

  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0x1000, 0, 0)'
!macroend

!macro customUnInstall
  !insertmacro ssakUnregisterOpenWith "mp4"
  !insertmacro ssakUnregisterOpenWith "mkv"
  !insertmacro ssakUnregisterOpenWith "mov"
  !insertmacro ssakUnregisterOpenWith "avi"
  !insertmacro ssakUnregisterOpenWith "webm"
  !insertmacro ssakUnregisterOpenWith "m4v"
  !insertmacro ssakUnregisterOpenWith "wmv"
  !insertmacro ssakUnregisterOpenWith "flv"
  !insertmacro ssakUnregisterOpenWith "ts"
  !insertmacro ssakUnregisterOpenWith "mts"
  !insertmacro ssakUnregisterOpenWith "m2ts"
  !insertmacro ssakUnregisterOpenWith "mpg"
  !insertmacro ssakUnregisterOpenWith "mpeg"

  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0x1000, 0, 0)'
!macroend
