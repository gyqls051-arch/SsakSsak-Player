# 싹싹플레이어 파일 연결, 옛 이름 정리, 설치 범위 고정.
# 설치 · 제거는 포장 목록(safe-install-guard.nsh)으로 확인한 파일만 지운다.
# 파일 연결: electron-builder 의 fileAssociations 는 확장자 기본값을 덮어쓰므로 쓰지 않는다.
# 앱 전용 ProgID(Ssgkimchi.SsakPlayer.<ext>)만 만들고 각 확장자의 OpenWithProgids 에만 등록한다.

!include LogicLib.nsh
!include "${__FILEDIR__}\safe-install-guard.nsh"

# 영상 확장자 목록은 electron/media-extensions.json 에서 만든다 (scripts/nsis-video-extensions.js).
!include "${__FILEDIR__}\video-extensions.nsh"

# 화면 이름은 싹싹플레이어로 바뀌었지만 0.3.1 까지는 실행 파일과 바로가기 · 설치 화면이
# 옛 이름(싹싹김치 플레이어)이었다. 덮어 설치할 때 옛 실행 파일 · 옛 바로가기 · 옛 파일 연결만
# 골라 정리하기 위해 옛 이름을 함께 기억한다.
!define SSAK_PRODUCT_NAME "싹싹플레이어"
!define SSAK_LEGACY_PRODUCT_NAME "싹싹김치 플레이어"
!define SSAK_LEGACY_EXE_NAME "싹싹김치 플레이어.exe"
!define SSAK_LEGACY_UNINSTALL_NAME "Uninstall 싹싹김치 플레이어.exe"
!define SSAK_LEGACY_SHORTCUT_NAME "싹싹김치 플레이어"

# 예전에 "모든 사용자"로 설치한 싹싹플레이어(HKLM 제거 정보)가 있으면 설치하지 않고 이 코드로 끝낸다.
!define SSAK_EXIT_PER_MACHINE 5

# 설치·제거 모두 현재 사용자로만 한다. 모든 사용자 선택 화면은 나오지 않는다(allowElevation: false).
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

# productName · 실행 파일 · 제품 이름은 모두 싹싹플레이어다.
# 설치/제거 화면 이름은 productName 에 기대지 않고 여기서 한 번 더 고정한다.
# electron-builder 기본 템플릿이 먼저 Name 을 선언하므로 warning 6029(-WX 오류)를 해당 줄에서만 끈다.
!macro customHeader
  !pragma warning disable 6029
  Name "싹싹플레이어" "싹싹플레이어"
  BrandingText "싹싹플레이어 ${VERSION}"
  !pragma warning default 6029
!macroend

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

# generic "Video File" 이 우리 실행 파일을 가리킬 때만 정리한다.
# 확장자 기본값이 이 ProgID 를 가리키면 매달린 연결을 막기 위해 그 값만 지운다.
!macro ssakCleanLegacyVideoFile
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\Video File\shell\open\command" ""
  !insertmacro ssakCommandPointsToApp
  ${if} $R0 == ""
  ${orIf} $R9 == "1"
    !insertmacro ssakCleanLegacyVideoExtensions
  ${endif}
  ${if} $R9 == "1"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\Video File"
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
!macro ssakDeleteOldExeIfOursImpl FILE STRICT
  ${if} ${FileExists} "${FILE}"
  ${andIfNot} ${FileExists} "${FILE}\*.*"
    Push $R9
    !insertmacro ssakReadProductName "${FILE}"
    ${if} $R9 == "${SSAK_PRODUCT_NAME}"
    ${orIf} $R9 == "${SSAK_LEGACY_PRODUCT_NAME}"
      ClearErrors
      SetFileAttributes "${FILE}" NORMAL
      Delete "${FILE}"
      ${if} ${FileExists} "${FILE}"
        ${if} "${STRICT}" == "1"
          ${IfNot} ${Silent}
            MessageBox MB_OK|MB_ICONSTOP|MB_SETFOREGROUND "예전 플레이어 제거 파일을 정리하지 못해 설치를 멈췄습니다. 백업 폴더의 restore.cmd로 되돌리거나 파일 잠금을 푼 뒤 다시 설치해 주세요." /SD IDOK
          ${EndIf}
          SetErrorLevel 87
          Quit
        ${else}
          DetailPrint "Old executable is in use, leaving it: ${FILE}"
        ${endif}
      ${endif}
    ${endif}
    Pop $R9
  ${endif}
!macroend

!macro ssakDeleteOldExeIfOurs FILE
  !insertmacro ssakDeleteOldExeIfOursImpl "${FILE}" "0"
!macroend

!macro ssakDeleteOldExeIfOursStrict FILE
  !insertmacro ssakDeleteOldExeIfOursImpl "${FILE}" "1"
!macroend

; UAC 로 권한을 올려 실행한 설치 파일은 막는다(일반 권한에서 쓸 수 있는 HKCU 의 옛 제거기를 올라간 권한으로 돌리게 되므로).
; 현재 토큰의 TokenElevationType(정보 종류 18): 1=UAC 꺼짐·기본 Administrator, 2=UAC 로 올라감, 3=일반 실행.
; 2 일 때만 안내하고 EXIT_CODE 로 끝낸다. 값을 못 읽으면 관리자일 때만 막는다. 옛 제거기를 부르기 전(customInit)에 쓴다.
!macro SSAK_BLOCK_UAC_ELEVATED EXIT_CODE
  Push $2
  Push $3
  Push $4
  Push $5
  StrCpy $5 "0"
  System::Call 'kernel32::GetCurrentProcess() p .r2'
  System::Call 'advapi32::OpenProcessToken(p r2, i 8, *p .r3) i .r4'
  ${If} $4 <> 0
    System::Call 'advapi32::GetTokenInformation(p r3, i 18, *i .r5, i 4, *i .r4) i .r2'
    ${If} $2 == 0
      StrCpy $5 "0"
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r3)'
  ${EndIf}
  ${If} $5 == "0"
  ${AndIf} ${UAC_IsAdmin}
    StrCpy $5 "2"
  ${EndIf}
  !ifdef SSAK_ELEV_DEBUG_LOG
    FileOpen $2 "$TEMP\ssak-elev-log.txt" a
    FileWrite $2 "elevationType=$5$\r$\n"
    FileClose $2
  !endif
  ${If} $5 == "2"
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONINFORMATION|MB_SETFOREGROUND "관리자 권한 없이 설치해 주세요. 설치 파일을 그냥 두 번 누르면 돼요." /SD IDOK
    ${EndIf}
    SetErrorLevel ${EXIT_CODE}
    Quit
  ${EndIf}
  Pop $5
  Pop $4
  Pop $3
  Pop $2
!macroend
# electron-builder 26.8.1 의 multiUser.nsh(setInstallModePerUser)는 이전 설치 위치가 없는 새 설치에서
# SHGetKnownFolderPath 가 돌려준 짧은 문자열 뒤로 NSIS_MAX_STRLEN(8192)자를 읽는다(*$2(&w8192 .s)).
# 힙 배치에 따라 읽기 범위가 접근 불가 영역에 걸리면 System.dll 이 0xc0000005 로 설치 시작 직후 죽는다
# (새 설치에서만, 가끔. 26.15 부터는 lstrcpynW 로 고쳐져 있다). 이전 설치 위치가 있으면 그 줄을 타지 않으므로,
# 새 설치일 때만 기본 위치를 임시로 적어 두고 customInit 에서 바로 지운다. 나중에 설치가 진짜 위치를 다시 적는다.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    Var /GLOBAL ssakTempInstallKey
    StrCpy $ssakTempInstallKey "0"
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 == ""
      WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\${APP_FILENAME}"
      StrCpy $ssakTempInstallKey "1"
    ${EndIf}
  !endif
!macroend
!macro customInit
  ${If} $ssakTempInstallKey == "1"
    DeleteRegValue HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    DeleteRegKey /ifempty HKCU "${INSTALL_REGISTRY_KEY}"
  ${EndIf}
  !insertmacro SSAK_BLOCK_UAC_ELEVATED ${SSAK_EXIT_PER_MACHINE}
  # 예전에 "모든 사용자"로 설치한 싹싹플레이어(HKLM)가 있으면 새로 설치하지 않고 멈춘다.
  # 설정과 최근 파일은 설치 폴더 밖(%APPDATA%)에 있어 제거해도 남는다. 관리자 권한 실행 자체는 막지 않는다.
  ReadRegStr $0 HKLM "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ReadRegStr $1 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 != ""
  ${OrIf} $1 != ""
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONINFORMATION|MB_SETFOREGROUND "예전에 모든 사용자용으로 설치한 싹싹플레이어가 있어요. 설정 > 앱에서 먼저 제거한 뒤 다시 실행해 주세요. 설정은 그대로 남아요." /SD IDOK
    ${EndIf}
    SetErrorLevel ${SSAK_EXIT_PER_MACHINE}
    Quit
  ${EndIf}
  # 명령줄 /allusers 도 같은 안내로 멈춘다(제거기 · 설치 과정을 부르기 전). /D 폴더 지정은 막지 않는다.
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/allusers" $1
  ${IfNot} ${Errors}
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONINFORMATION|MB_SETFOREGROUND "이 앱은 지금 사용자용으로만 설치할 수 있어요." /SD IDOK
    ${EndIf}
    SetErrorLevel ${SSAK_EXIT_PER_MACHINE}
    Quit
  ${EndIf}
  ClearErrors
!macroend

!macro SSAK_PRE_INSTALL_EXTRA_CHECK
  Push $R8
  Push $R9
  !insertmacro ssakCheckLegacyOrigin "$INSTDIR\${SSAK_LEGACY_EXE_NAME}"
  !insertmacro ssakCheckLegacyOrigin "$INSTDIR\${SSAK_LEGACY_UNINSTALL_NAME}"
  Pop $R9
  Pop $R8
!macroend

!macro ssakCheckLegacyOrigin FILE
  ${if} ${FileExists} "${FILE}"
  ${andIfNot} ${FileExists} "${FILE}\*.*"
    StrCpy $R9 ""
    !insertmacro ssakReadProductName "${FILE}"
    ${if} $R9 != "${SSAK_PRODUCT_NAME}"
    ${andIf} $R9 != "${SSAK_LEGACY_PRODUCT_NAME}"
      ${IfNot} ${Silent}
        MessageBox MB_OK|MB_ICONSTOP|MB_SETFOREGROUND "예전 플레이어 파일의 출처를 확인하지 못해 설치를 멈췄습니다. 파일은 그대로 두었습니다. 지원 안내를 확인해 주세요." /SD IDOK
      ${EndIf}
      SetErrorLevel 87
      Quit
    ${endif}
  ${endif}
!macroend

!macro customInstall
  !insertmacro ssakCleanLegacyVideoFile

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
  !insertmacro ssakDeleteOldExeIfOursStrict "$INSTDIR\${SSAK_LEGACY_EXE_NAME}"
  !insertmacro ssakDeleteOldExeIfOursStrict "$INSTDIR\${SSAK_LEGACY_UNINSTALL_NAME}"

  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0x1000, 0, 0)'

  ; 파일 교체와 전환 백업 마무리가 끝난 뒤에만 완료 표시를 남긴다. 앱은 이 표시의 버전이 자기 버전과 같을 때만
  ; "업데이트했어요"로 보고, 아니면 "다시 설치하기"를 보여 준다. 설치가 중간에 멈추면 이 줄까지 오지 못해 표시가 없거나 옛 버전이다.
  !insertmacro SSAK_FINISH_TRANSITION
  Push $R9
  Delete "$INSTDIR\install-complete.txt"
  ClearErrors
  FileOpen $R9 "$INSTDIR\install-complete.txt" w
  ${IfNot} ${Errors}
    FileWrite $R9 "${VERSION}"
    FileClose $R9
  ${EndIf}
  Pop $R9
!macroend

!macro customUnInstall
  Delete "$INSTDIR\install-complete.txt"
  !insertmacro ssakDeleteOldExeIfOurs "$INSTDIR\${SSAK_LEGACY_EXE_NAME}"
  !insertmacro ssakDeleteOldExeIfOurs "$INSTDIR\${SSAK_LEGACY_UNINSTALL_NAME}"

  !insertmacro ssakUnregisterVideoExtensions

  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0x1000, 0, 0)'
!macroend
