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
!else
  !searchreplace KUPA_CACHE_DIR "${APP_INSTALLER_STORE_FILE}" "\installer.exe" ""
  # Siblings of the install folder: on its volume, so replacing the app only renames.
  !define KUPA_NEW_DIR "$INSTDIR-kupa-update-new"
  !define KUPA_OLD_DIR "$INSTDIR-kupa-update-old"

  !macro customHeader
    # Moves each entry of $0 into $1 and leaves the one that would not move in $5. The folder itself
    # stays, so a process whose working folder it is cannot block the swap.
    Function kupaMoveEntries
      StrCpy $4 0
      StrCpy $5 ""
      CreateDirectory "$1"
      nextEntry:
        FindFirst $2 $3 "$0\*.*"
      checkEntry:
        StrCmp $3 "" allMoved
        StrCmp $3 "." skipEntry
        StrCmp $3 ".." skipEntry
        FindClose $2
        ClearErrors
        Rename "$0\$3" "$1\$3"
        IfErrors 0 nextEntry
        # A virus scan or a server that is still closing lets go within seconds.
        ${If} $4 < 40
          IntOp $4 $4 + 1
          Sleep 250
          Goto nextEntry
        ${EndIf}
        StrCpy $5 $3
        Return
      skipEntry:
        FindNext $2 $3
        Goto checkEntry
      allMoved:
        FindClose $2
        ClearErrors
    FunctionEnd

    Function kupaRestoreOld
      StrCpy $0 "${KUPA_OLD_DIR}"
      StrCpy $1 "$INSTDIR"
      Call kupaMoveEntries
      RMDir "${KUPA_OLD_DIR}"
    FunctionEnd

    # $R8 is the text to show, $R9 the reason the app reads on its next start.
    Function kupaInstallFailed
      SetOutPath $PLUGINSDIR
      RMDir /r "${KUPA_NEW_DIR}"
      CreateDirectory "$LOCALAPPDATA\${KUPA_CACHE_DIR}"
      WriteINIStr "$LOCALAPPDATA\${KUPA_CACHE_DIR}\install-error.ini" "install" "version" "${VERSION}"
      WriteINIStr "$LOCALAPPDATA\${KUPA_CACHE_DIR}\install-error.ini" "install" "reason" "$R9"
      MessageBox MB_OK|MB_ICONSTOP "$R8" /SD IDOK
      # The app closed itself for this update. Bring back the version that is still installed.
      ${If} ${isForceRun}
      ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        HideWindow
        ${StdUtils.ExecShellAsUser} $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" ""
      ${EndIf}
      SetErrorLevel 2
      Quit
    FunctionEnd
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
  Push $4
  StrCpy $2 0
  StrCpy $3 "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  # 5 seconds, or 30 for an update: the app that started it is still closing.
  StrCpy $4 20
  ${If} ${isUpdated}
    StrCpy $4 120
  ${EndIf}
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
      ${If} $2 < $4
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
    !ifdef BUILD_UNINSTALLER
      SetErrorLevel 2
      Quit
    !else
      StrCpy $R8 "$0"
      StrCpy $R9 "in-use"
      Call kupaInstallFailed
    !endif
  kupaReady:
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
    ClearErrors
!macroend

!macro kupaExpectedContent ARCH
  !ifdef APP_${ARCH}
    ${If} $packageArch == "${ARCH}"
      StrCpy $R7 "${APP_${ARCH}_CONTENT}"
    ${EndIf}
  !endif
!macroend

!macro kupaFail REASON ZH EN
  StrCpy $R9 "${REASON}"
  StrCpy $R8 "${EN}"
  ${If} $LANGUAGE == 2052
    StrCpy $R8 "${ZH}"
  ${EndIf}
  Call kupaInstallFailed
!macroend

# Unpacks the new app beside the old one and checks it before the old one moves, so a full disk, a
# locked file or a damaged package leaves the installed version working.
!macro customReplaceApplication
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $R7
  SetOutPath $PLUGINSDIR

  # Power loss in the middle of an earlier swap.
  ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${AndIf} ${FileExists} "${KUPA_OLD_DIR}\${APP_EXECUTABLE_FILENAME}"
    Call kupaRestoreOld
  ${EndIf}
  RMDir /r "${KUPA_OLD_DIR}"
  RMDir /r "${KUPA_NEW_DIR}"

  !ifdef COMPRESS
    SetCompress off
  !endif
  Var /GLOBAL packageArch
  !insertmacro identify_package
  !insertmacro compute_files_for_current_arch
  !ifdef COMPRESS
    SetCompress "${COMPRESS}"
  !endif

  SetOutPath "${KUPA_NEW_DIR}"
  Nsis7z::Extract "$PLUGINSDIR\app-$packageArch.7z"
  SetOutPath $PLUGINSDIR
  # The plugin reports neither a full disk nor an entry it cannot decode.
  StrCpy $R7 "missing"
  !insertmacro kupaExpectedContent 32
  !insertmacro kupaExpectedContent 64
  !insertmacro kupaExpectedContent ARM64
  ${GetSize} "${KUPA_NEW_DIR}" "/S=0B" $0 $1 $2
  ${If} "$0/$1" != $R7
    !insertmacro kupaFail "unpack" \
      "新版本没有完整解压（$0/$1，应为 $R7）。请检查磁盘空间后重试。原来的版本没有改动。" \
      "The new version did not unpack completely ($0/$1, expected $R7). Check free disk space and retry. The installed version was not changed."
  ${EndIf}
  Delete "$PLUGINSDIR\app-$packageArch.7z"

  StrCpy $0 "$INSTDIR"
  StrCpy $1 "${KUPA_OLD_DIR}"
  Call kupaMoveEntries
  ${If} $5 != ""
    StrCpy $R7 $5
    Call kupaRestoreOld
    !insertmacro kupaFail "in-use" \
      "$INSTDIR\$R7 正被占用，无法更新。请关闭正在使用它的程序后重试。原来的版本没有改动。" \
      "$INSTDIR\$R7 is in use. Close the program that uses it and retry. The installed version was not changed."
  ${EndIf}
  StrCpy $0 "${KUPA_NEW_DIR}"
  StrCpy $1 "$INSTDIR"
  Call kupaMoveEntries
  ${If} $5 != ""
    StrCpy $R7 $5
    StrCpy $0 "$INSTDIR"
    StrCpy $1 "${KUPA_NEW_DIR}"
    Call kupaMoveEntries
    Call kupaRestoreOld
    !insertmacro kupaFail "replace" \
      "无法把 $R7 放进 $INSTDIR。已恢复原来的版本，请重试。" \
      "Could not put $R7 into $INSTDIR. The previous version was restored. Please retry."
  ${EndIf}
  RMDir "${KUPA_NEW_DIR}"

  # The updater overwrites installer.exe with this package. Keep the replaced version's installer:
  # it is the way back when the new version does not start.
  StrCpy $0 "$LOCALAPPDATA\${KUPA_CACHE_DIR}\installer.exe"
  StrCpy $1 "$LOCALAPPDATA\${KUPA_CACHE_DIR}\previous-installer.exe"
  ReadRegStr $2 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ${If} $2 != ""
  ${AndIf} $2 != "${VERSION}"
  ${AndIf} $EXEPATH != $0
  ${AndIf} $EXEPATH != $1
  ${AndIf} ${FileExists} "$0"
    Delete "$1"
    Rename "$0" "$1"
  ${EndIf}
  Delete "$LOCALAPPDATA\${KUPA_CACHE_DIR}\install-error.ini"

  Pop $R7
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  ClearErrors
!macroend

!macro customInstall
  RMDir /r "${KUPA_OLD_DIR}"
  ClearErrors
  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
    ${IfNot} ${FileExists} "$newStartMenuLink"
      !insertmacro createMenuDirectory
      CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${EndIf}
  !endif
!macroend
