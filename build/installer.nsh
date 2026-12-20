# 설치본 제거 · 업데이트 때 앱이 설치한 파일만 지운다.
#
# electron-builder 의 기본 동작은 설치 폴더를 통째로(RMDir /r $INSTDIR) 지우므로, 사용자가 그 안에
# 넣어 둔 영상 · 메모 · 다른 프로그램까지 사라진다. 여기서는 실제로 포장한 파일의 이름만 지우고,
# 폴더는 비어 있을 때만 지운다.
#
# 파일 목록은 포장할 때마다 scripts/nsis-app-files.js 가 만든다 (scripts/build-hooks.js 의 afterPack).
# 목록이 없으면 아래 !include 가 실패해 설치본 자체가 만들어지지 않는다.

!include "$%SSAKSSAK_APP_FILES_NSH%"
# 영상 확장자 목록은 electron/media-extensions.json 에서 만든다 (scripts/nsis-video-extensions.js).
!include "$%SSAKSSAK_VIDEO_EXTS_NSH%"
# electron-builder 본 빌드에서만 기본 실행 중 검사(_CHECK_APP_RUNNING)에 필요한 함수를 포함한다.
# installer.nsh 만 따로 컴파일하는 시험 스크립트에는 쓰지 않는 함수라 넣지 않는다.
!ifdef PRODUCT_FILENAME
  !include "getProcessInfo.nsh"
!endif

# 화면 이름은 싹싹플레이어로 바뀌었지만 0.3.1 까지는 실행 파일과 바로가기 · 설치 화면이
# 옛 이름(싹싹김치 플레이어)이었다. 덮어 설치할 때 옛 실행 파일 · 옛 바로가기 · 옛 파일 연결만
# 골라 정리하기 위해 옛 이름을 함께 기억한다.
!define SSAK_PRODUCT_NAME "싹싹플레이어"
!define SSAK_LEGACY_PRODUCT_NAME "싹싹김치 플레이어"
!define SSAK_LEGACY_EXE_NAME "싹싹김치 플레이어.exe"
!define SSAK_LEGACY_UNINSTALL_NAME "Uninstall 싹싹김치 플레이어.exe"
!define SSAK_LEGACY_SHORTCUT_NAME "싹싹김치 플레이어"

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

# 기본 실행 중 검사(_CHECK_APP_RUNNING)는 새 실행 파일 이름(싹싹플레이어.exe)만 본다.
# 이름이 바뀌기 전 버전(싹싹김치 플레이어.exe)이 이 설치 폴더에서 재생 중이면 덮어 설치가
# 그 파일을 못 지우고 남기므로, 같은 흐름으로 확인 → 닫기 → 기다리기를 한 번 더 한다.
!macro customCheckAppRunning
  Var /GLOBAL pid
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING

  ${if} ${FileExists} "$INSTDIR\${SSAK_LEGACY_EXE_NAME}"
    !insertmacro FIND_PROCESS "${SSAK_LEGACY_EXE_NAME}" $R0
    ${if} $R0 == 0
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "이전 버전(싹싹김치 플레이어)이 실행 중입니다.$\r$\n확인을 누르면 닫고 설치합니다.$\r$\n닫히지 않으면 직접 닫아 주세요." /SD IDOK IDOK ssakLegacyStop
      Quit

      ssakLegacyStop:
      DetailPrint "$(appClosing)"
      !insertmacro KILL_PROCESS "${SSAK_LEGACY_EXE_NAME}" 0
      Sleep 300
      StrCpy $R1 0

      ssakLegacyLoop:
        IntOp $R1 $R1 + 1
        !insertmacro FIND_PROCESS "${SSAK_LEGACY_EXE_NAME}" $R0
        ${if} $R0 == 0
          Sleep 1000
          !insertmacro KILL_PROCESS "${SSAK_LEGACY_EXE_NAME}" 1
          !insertmacro FIND_PROCESS "${SSAK_LEGACY_EXE_NAME}" $R0
          ${if} $R0 == 0
            DetailPrint `Waiting for "${SSAK_LEGACY_EXE_NAME}" to close.`
            Sleep 2000
          ${else}
            Goto ssakLegacyNotRunning
          ${endif}
        ${else}
          Goto ssakLegacyNotRunning
        ${endif}
        ${if} $R1 > 1
          MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "이전 버전(싹싹김치 플레이어)을 닫지 못했습니다.$\r$\n직접 닫은 뒤 다시 시도를 눌러 주세요." /SD IDCANCEL IDRETRY ssakLegacyLoop
          Quit
        ${else}
          Goto ssakLegacyLoop
        ${endif}
      ssakLegacyNotRunning:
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

# productName · 실행 파일 · 제품 이름은 모두 싹싹플레이어다. 설정 폴더(package.json name)와
# 설치 폴더(appId 기준 · 이름과 무관)는 그대로라 기존 사용자의 설정이 남는다.
# 설치/제거 화면 이름은 productName 에 기대지 않고 여기서 한 번 더 고정한다.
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

# $R0 의 명령 끝이 이 앱 실행 파일(지금 이름 또는 옛 이름)을 여는 모양인지 본다. 결과는 $R9("1" 또는 "0").
!macro ssakCommandPointsToApp
  StrCpy $R9 "0"
  StrLen $R2 $R0

  # …\싹싹플레이어.exe "%1"  ·  …\싹싹김치 플레이어.exe "%1"
  StrCpy $R1 "\${APP_EXECUTABLE_FILENAME} $\"%1$\""
  StrLen $R3 $R1
  IntOp $R4 $R2 - $R3
  ${if} $R4 >= 0
    StrCpy $R5 $R0 $R3 $R4
    ${if} $R5 == $R1
      StrCpy $R9 "1"
    ${endif}
  ${endif}

  # …\싹싹플레이어.exe" "%1"  ·  …\싹싹김치 플레이어.exe" "%1"
  StrCpy $R1 "\${APP_EXECUTABLE_FILENAME}$\" $\"%1$\""
  StrLen $R3 $R1
  IntOp $R4 $R2 - $R3
  ${if} $R4 >= 0
    StrCpy $R5 $R0 $R3 $R4
    ${if} $R5 == $R1
      StrCpy $R9 "1"
    ${endif}
  ${endif}

  # 0.3.1 까지 등록한 "Video File" 연결은 옛 실행 파일을 가리킨다.
  ${if} $R9 != "1"
    StrCpy $R1 "\${SSAK_LEGACY_EXE_NAME} $\"%1$\""
    StrLen $R3 $R1
    IntOp $R4 $R2 - $R3
    ${if} $R4 >= 0
      StrCpy $R5 $R0 $R3 $R4
      ${if} $R5 == $R1
        StrCpy $R9 "1"
      ${endif}
    ${endif}

    StrCpy $R1 "\${SSAK_LEGACY_EXE_NAME}$\" $\"%1$\""
    StrLen $R3 $R1
    IntOp $R4 $R2 - $R3
    ${if} $R4 >= 0
      StrCpy $R5 $R0 $R3 $R4
      ${if} $R5 == $R1
        StrCpy $R9 "1"
      ${endif}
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
      !insertmacro ssakCleanLegacyVideoExtensions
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

# 구버전(싹싹김치 플레이어)에서 올릴 때 대상이 우리 실행 파일(지금 이름 또는 옛 이름)인 바로가기만 정리한다.
!macro ssakRemoveLegacyShortcut LINK
  Push $R9
  !insertmacro ssakMatchShortcutTarget "${LINK}" "$appExe" $R9
  ${if} $R9 != "1"
    !insertmacro ssakMatchShortcutTarget "${LINK}" "$INSTDIR\${SSAK_LEGACY_EXE_NAME}" $R9
  ${endif}
  ${if} $R9 == "1"
    WinShell::UninstShortcut "${LINK}"
    Delete "${LINK}"
    StrCpy $R8 "1"
  ${endif}
  Pop $R9
!macroend

# 바로가기가 OLD_EXE 를 가리키면 새 실행 파일을 가리키게 다시 만든다.
# 다른 프로그램을 가리키거나 읽을 수 없으면 건드리지 않는다.
!macro ssakRepointShortcut LINK OLD_EXE
  Push $R9
  !insertmacro ssakMatchShortcutTarget "${LINK}" "${OLD_EXE}" $R9
  ${if} $R9 == "1"
    CreateShortCut "${LINK}" "$appExe" "" "$appExe" 0 "" "" "${SSAK_PRODUCT_NAME}"
    ClearErrors
    WinShell::SetLnkAUMI "${LINK}" "${APP_ID}"
  ${endif}
  Pop $R9
!macroend

# 파일 속성의 제품 이름을 $R9 에 읽는다. 읽지 못하면 "none".
!macro ssakReadProductName FILE
  StrCpy $R9 "none"
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8
  Push $9
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8

  StrCpy $0 "${FILE}"
  System::Call 'version::GetFileVersionInfoSizeW(w "$0", *i .R1) i.R2'
  ${if} $R2 > 0
    System::Alloc $R2
    Pop $R4
    System::Call 'version::GetFileVersionInfoW(w "$0", i 0, i $R2, p R4) i.R5'
    ${if} $R5 != 0
      System::Call 'version::VerQueryValueW(p R4, w "\VarFileInfo\Translation", *p .R6, *i .R7) i.R8'
      ${if} $R8 != 0
        System::Call '*$R6(&i2 .R1, &i2 .R2)'
        IntFmt $R3 "%x" $R1
        StrLen $R5 $R3
        ${if} $R5 == 1
          StrCpy $R3 "000$R3"
        ${elseIf} $R5 == 2
          StrCpy $R3 "00$R3"
        ${elseIf} $R5 == 3
          StrCpy $R3 "0$R3"
        ${endif}
        IntFmt $R5 "%x" $R2
        StrLen $R6 $R5
        ${if} $R6 == 1
          StrCpy $R5 "000$R5"
        ${elseIf} $R6 == 2
          StrCpy $R5 "00$R5"
        ${elseIf} $R6 == 3
          StrCpy $R5 "0$R5"
        ${endif}
        StrCpy $0 "\StringFileInfo\$R3$R5\ProductName"
        System::Call 'version::VerQueryValueW(p R4, w "$0", *p .R6, *i .R7) i.R8'
        ${if} $R8 != 0
          System::Call 'kernel32::lstrcpynW(w .R9, p R6, i 260)'
        ${endif}
      ${endif}
    ${endif}
    ${if} $R4 != 0
      System::Free $R4
    ${endif}
  ${endif}

  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $9
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

# 옛 실행 파일이 우리 앱(제품 이름이 새 이름이거나 옛 이름)일 때만 지운다.
# 사용자가 같은 이름으로 넣어 둔 다른 파일은 제품 이름이 달라 남는다.
!macro ssakDeleteOldExeIfOurs FILE
  ${if} ${FileExists} "${FILE}"
  ${andIfNot} ${FileExists} "${FILE}\*.*"
    Push $R9
    !insertmacro ssakReadProductName "${FILE}"
    ${if} $R9 == "${SSAK_PRODUCT_NAME}"
    ${orIf} $R9 == "${SSAK_LEGACY_PRODUCT_NAME}"
      ClearErrors
      SetFileAttributes "${FILE}" NORMAL
      Delete "${FILE}"
      ${if} ${Errors}
        DetailPrint "Old executable is in use, leaving it: ${FILE}"
      ${endif}
    ${endif}
    Pop $R9
  ${endif}
!macroend

!macro customInstall
  !insertmacro ssakCleanMarkedLegacyVideoFile

  !insertmacro ssakRegisterVideoExtensions

  Push $R8
  StrCpy $R8 "0"
  !insertmacro ssakRemoveLegacyShortcut "$DESKTOP\${SSAK_LEGACY_SHORTCUT_NAME}.lnk"
  !insertmacro ssakRemoveLegacyShortcut "$SMPROGRAMS\${SSAK_LEGACY_SHORTCUT_NAME}.lnk"
  Pop $R8

  # 바로가기 이름은 이미 싹싹플레이어지만 옛 실행 파일을 가리키던 링크는 새 실행 파일로 다시 연결한다.
  !insertmacro ssakRepointShortcut "$DESKTOP\${SSAK_PRODUCT_NAME}.lnk" "$INSTDIR\${SSAK_LEGACY_EXE_NAME}"
  !insertmacro ssakRepointShortcut "$SMPROGRAMS\${SSAK_PRODUCT_NAME}.lnk" "$INSTDIR\${SSAK_LEGACY_EXE_NAME}"

  # 옛 실행 파일 · 옛 제거 파일은 우리 앱일 때만 지운다.
  !insertmacro ssakDeleteOldExeIfOurs "$INSTDIR\${SSAK_LEGACY_EXE_NAME}"
  !insertmacro ssakDeleteOldExeIfOurs "$INSTDIR\${SSAK_LEGACY_UNINSTALL_NAME}"

  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0x1000, 0, 0)'
!macroend

!macro customUnInstall
  !insertmacro ssakDeleteOldExeIfOurs "$INSTDIR\${SSAK_LEGACY_EXE_NAME}"
  !insertmacro ssakDeleteOldExeIfOurs "$INSTDIR\${SSAK_LEGACY_UNINSTALL_NAME}"

  !insertmacro ssakUnregisterVideoExtensions

  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0x1000, 0, 0)'
!macroend
