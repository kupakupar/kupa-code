# Compile with makensis /WX /DPROBE_OUT=<absolute-path> installer-lock.nsi.
# The probe never installs anything. The only running image it uses is itself.
Unicode true
Name "Kupa installer lock test"
RequestExecutionLevel user
SilentInstall silent
OutFile "${PROBE_OUT}"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!define BUILD_UNINSTALLER
!define PRODUCT_NAME "Kupa installer lock test"
!define APP_EXECUTABLE_FILENAME "$EXEFILE"
!include "..\..\apps\desktop\resources\installer.nsh"

Section
  ${GetParameters} $0
  ${If} $0 == "probe"
  ${OrIf} $0 == "redirect"
    !insertmacro customCheckAppRunning
    ${If} $0 == "redirect"
      StrCpy $INSTDIR "$INSTDIR\other"
    ${EndIf}
    !insertmacro customUnInit
    SetErrorLevel 0
    Quit
  ${EndIf}

  InitPluginsDir
  StrCpy $1 "$PLUGINSDIR\Kupa ' Test"
  ExecWait '"$EXEPATH" probe /D=$1' $0
  IfErrors failed
  StrCmp $0 0 0 failed
  CreateDirectory "$1"
  FileOpen $0 "$1\$EXEFILE" w
  FileWrite $0 "unchanged"
  FileClose $0
  IfErrors failed

  # An unlocked file with the running image's name must stay untouched.
  ExecWait '"$EXEPATH" probe /D=$1' $0
  IfErrors failed
  StrCmp $0 0 0 failed
  FileOpen $0 "$1\$EXEFILE" r
  FileRead $0 $2
  FileClose $0
  StrCmp $2 "unchanged" 0 failed

  # initMultiUser must never redirect removal after the image has been checked.
  ExecWait '"$EXEPATH" redirect /D=$1' $0
  IfErrors failed
  StrCmp $0 2 0 failed

  # Access denied and a running image must both fail closed, including in silent mode.
  CreateDirectory "$1\invalid\$EXEFILE"
  ExecWait '"$EXEPATH" probe /D=$1\invalid' $0
  IfErrors failed
  StrCmp $0 2 0 failed
  ExecWait '"$EXEPATH" probe /D=$EXEDIR' $0
  IfErrors failed
  StrCmp $0 2 0 failed
  SetErrorLevel 0
  Quit

  failed:
    SetErrorLevel 1
SectionEnd
