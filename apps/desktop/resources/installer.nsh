!ifdef BUILD_UNINSTALLER
  Var kupaCheckedDir

  # One-click uninstall checks before initMultiUser re-reads InstallLocation.
  !macro customUnInit
    ${If} $kupaCheckedDir != ""
    ${AndIf} $kupaCheckedDir != "$INSTDIR"
      MessageBox MB_OK|MB_ICONSTOP "The installation directory changed. Uninstall cancelled." /SD IDOK
      SetErrorLevel 2
      Quit
    ${EndIf}
  !macroend
!endif

# Check the exact image, including during silent uninstall. Never ask a process
# to exit: an unrelated portable copy can have the same name as our executable.
!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    StrCpy $kupaCheckedDir "$INSTDIR"
  !else
    !ifndef KUPA_SAFE_UPGRADE
      !error "Missing app-builder-lib upgrade guard. Install the locked dependencies."
    !endif
  !endif
  Push $0
  Push $1
  Push $2
  Push $3
  StrCpy $2 0
  StrCpy $3 "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  kupaCheck:
    # GENERIC_WRITE, no sharing, OPEN_EXISTING. Never create or truncate the file.
    StrCpy $1 87
    StrLen $0 $3
    ${If} $INSTDIR == ""
    ${OrIf} $0 >= 260
      Goto kupaBlocked
    ${EndIf}
    System::Call 'kernel32::CreateFileW(w r3, i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r0 ?e'
    Pop $1
    ${If} $0 != -1
      System::Call 'kernel32::CloseHandle(p r0) i.r0'
      StrCmp $0 1 kupaReady kupaBlocked
    ${EndIf}
    # Only a missing file or directory is a clean first install.
    StrCmp $1 2 kupaReady
    StrCmp $1 3 kupaReady
    # Let a self-update finish shutting down, without forcing it or waiting forever.
    ${If} $1 == 32
    ${OrIf} $1 == 33
      ${If} $2 < 20
        IntOp $2 $2 + 1
        Sleep 250
        Goto kupaCheck
      ${EndIf}
    ${EndIf}
  kupaBlocked:
    StrCpy $0 "Cannot safely replace or remove $3 (Windows $1). Close this copy of ${PRODUCT_NAME}, check permissions and retry."
    ${If} $LANGUAGE == 2052
      StrCpy $0 "无法安全替换或移除 $3（Windows 错误 $1）。请退出该目录中的 ${PRODUCT_NAME}，检查文件权限后重试。"
    ${EndIf}
    DetailPrint "$0"
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$0" /SD IDCANCEL IDRETRY kupaCheck
    SetErrorLevel 2
    Quit
  kupaReady:
    Pop $3
    Pop $2
    Pop $1
    Pop $0
    ClearErrors
!macroend

# An old uninstaller may still kill processes by image name. Use the uninstaller
# from this same package for the usual --updated transaction, never the old binary.
!macro customStageUpgradeUninstaller
  !define KUPA_SAFE_UPGRADE
  ${If} $installationDir != "$INSTDIR"
  ${OrIf} $uninstallerFileName != "$INSTDIR\${UNINSTALL_FILENAME}"
  ${OrIfNot} ${FileExists} "$uninstallerFileName"
  ${OrIfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    MessageBox MB_OK|MB_ICONSTOP "Cannot verify the previous ${PRODUCT_NAME} installation at $INSTDIR. Upgrade cancelled." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  ClearErrors
  File "/oname=$PLUGINSDIR\old-uninstaller.exe" "${UNINSTALLER_OUT_FILE}"
  IfErrors 0 +3
    SetErrorLevel 2
    Quit
!macroend

!macro customInstall
  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
    ${IfNot} ${FileExists} "$newStartMenuLink"
      !insertmacro createMenuDirectory
      CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${EndIf}
  !endif
!macroend
