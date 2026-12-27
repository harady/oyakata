!include "LogicLib.nsh"
!include "FileFunc.nsh"

!ifdef BUILD_UNINSTALLER
  # Something of the app cannot be closed. Ask whether to try again; the error flag is set when not.
  # The builder makes every uninstall silent once it is confirmed, so the command line tells whether
  # someone is there to answer: with /S nothing is shown. Without /SD the message shows all the same.
  Function un.AskToRetry
    Push $R0
    Push $R1
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/S" $R1
    ${If} ${Errors}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" IDCANCEL stop
      ClearErrors
      Goto done
    ${EndIf}
    stop:
      SetErrors
    done:
    Pop $R1
    Pop $R0
  FunctionEnd

  # Windows keeps a program's file in use until the last process of it is gone. Wait for that, 10
  # seconds at most; the error flag is set when it is still in use then. Asking to write tells it
  # (error 32) and changes nothing; asking to delete is allowed even while the program runs.
  Function un.WaitUntilFree
    Exch $0
    Push $1
    Push $2
    Push $3
    StrCpy $3 0
    ${Do}
      System::Call 'kernel32::CreateFileW(w r0, i 2, i 7, p 0, i 3, i 0, p 0) p .r1 ?e'
      Pop $2
      ${If} $1 <> -1
        System::Call 'kernel32::CloseHandle(p r1)'
        ${ExitDo}
      ${EndIf}
      ${If} $2 <> 32
        ${ExitDo}
      ${EndIf}
      IntOp $3 $3 + 1
      Sleep 100
    ${LoopUntil} $3 >= 100
    ClearErrors
    ${If} $3 >= 100
      SetErrors
    ${EndIf}
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  # Check before removing any files if a host without a usable note still holds the runtime.
  Function un.CheckSessionHostRuntime
    ClearErrors
    FindFirst $1 $2 "$0\runtime-electron-*"
    ${If} ${Errors}
      ClearErrors
      Return
    ${EndIf}
    ${Do}
      System::Call 'kernel32::GetFileAttributesW(w "$0\$2") i .r3'
      IntOp $3 $3 & 0x410
      ${If} $3 = 0x10
        System::Call 'kernel32::GetFileAttributesW(w "$0\$2\oyakata-host.exe") i .r3'
        IntOp $3 $3 & 0x410
        ${If} $3 = 0
          Push "$0\$2\oyakata-host.exe"
          Call un.WaitUntilFree
          ${If} ${Errors}
            FindClose $1
            SetErrors
            Return
          ${EndIf}
        ${EndIf}
      ${EndIf}
      ClearErrors
      FindNext $1 $2
    ${LoopUntil} ${Errors}
    FindClose $1
    ClearErrors
  FunctionEnd

  # Remove a folder of ours without following reparse points, including junctions and symbolic links.
  Function un.RemoveOwnDirectory
    Exch $0
    Push $1
    Push $2
    Push $3

    System::Call 'kernel32::GetFileAttributesW(w r0) i .r1'
    IntOp $1 $1 & 0x410
    ${If} $1 = 0x10
      ClearErrors
      FindFirst $1 $2 "$0\*"
      ${IfNot} ${Errors}
        ${Do}
          ${If} $2 != "."
          ${AndIf} $2 != ".."
            System::Call 'kernel32::GetFileAttributesW(w "$0\$2") i .r3'
            IntOp $3 $3 & 0x410
            ${If} $3 = 0x10
              Push "$0\$2"
              Call un.RemoveOwnDirectory
            ${ElseIf} $3 = 0
              Delete "$0\$2"
            ${EndIf}
          ${EndIf}
          ClearErrors
          FindNext $1 $2
        ${LoopUntil} ${Errors}
        FindClose $1
      ${EndIf}
      RMDir "$0"
    ${EndIf}

    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd
!endif

# Before anything is replaced, what runs from the app's folder has to end: the builder's own check sees to
# it. When that cannot be stopped, it asks for it to be closed, or in a silent install ends without a word.
# After an update Oyakata took by itself with no window open (src/main/updateAlone.ts) nobody is there, and
# the app would stay closed: then the version before, which nothing has touched yet, is started again.
!include "getProcessInfo.nsh"
Var pid

!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  !ifndef BUILD_UNINSTALLER
    ReadEnvStr $R1 OYAKATA_UPDATE_ALONE
    ${If} $R1 != ""
      ${GetProcessInfo} 0 $pid $1 $2 $3 $4
      StrCpy $R1 0
      ${Do}
        !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
        ${If} $R0 != 0
          ${ExitDo}
        ${EndIf}
        IntOp $R1 $R1 + 1
        ${If} $R1 > 8
          Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --updated'
          SetErrorLevel 2
          Quit
        ${EndIf}
        # It is given a moment to end by itself first.
        Sleep 1000
        ${If} $R1 > 1
          !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 1
        ${EndIf}
      ${Loop}
    ${Else}
      !insertmacro _CHECK_APP_RUNNING
    ${EndIf}
  !else
    !insertmacro _CHECK_APP_RUNNING
  !endif
!macroend

# The version before could not be removed (one of its files is in use): it is left as it was. The
# builder's own words for it, except when Oyakata took the update by itself with no window open
# (src/main/updateAlone.ts): nobody is there to answer, so the version before is started again.
!macro customUnInstallCheck
  ${If} ${Errors}
    DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  ${ElseIf} $R0 != 0
    DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
    ReadEnvStr $R1 OYAKATA_UPDATE_ALONE
    ${If} $R1 != ""
    ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --updated'
    ${Else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    ${EndIf}
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customInstall
  # Links that open the New session page with a message (oyakata://new?...), for this user only. The
  # link is the only argument, with no "--" before it: the program then refuses to start when something
  # that looks like a switch comes after the link.
  WriteRegStr HKCU "Software\Classes\oyakata" "" "URL:${PRODUCT_NAME}"
  WriteRegStr HKCU "Software\Classes\oyakata" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\oyakata\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\oyakata\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro customUnInit
  # The builder has closed the app by this point. Ask only this installation's host to stop.
  ${IfNot} ${isUpdated}
    ${If} $LOCALAPPDATA != ""
      Push $0
      Push $1
      Push $2
      Push $3
      System::Call 'kernel32::GetFileAttributesW(w "$LOCALAPPDATA\${PRODUCT_NAME}") i .r0'
      IntOp $0 $0 & 0x410
      ${If} $0 = 0x10
        StrCpy $0 "$LOCALAPPDATA\${PRODUCT_NAME}\host"
        System::Call 'kernel32::GetFileAttributesW(w r0) i .r3'
        IntOp $3 $3 & 0x410
        ${If} $3 = 0x10
          stopSessionHost:
          ClearErrors
          ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
            ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --stop-session-host-for-uninstall' $3
            ${If} ${Errors}
            ${OrIf} $3 != 0
              Goto sessionHostStillRunning
            ${EndIf}
          ${EndIf}
          Call un.CheckSessionHostRuntime
          ${If} ${Errors}
            Goto sessionHostStillRunning
          ${EndIf}
        ${EndIf}
      ${EndIf}
      Pop $3
      Pop $2
      Pop $1
      Pop $0
    ${EndIf}
  ${EndIf}
  Goto sessionHostReady

sessionHostStillRunning:
  Call un.AskToRetry
  ${IfNot} ${Errors}
    Goto stopSessionHost
  ${EndIf}
  SetErrorLevel 1
  Abort

sessionHostReady:
!macroend

!macro customUnInstall
  # Updates and installs over the app run the old uninstaller too (--updated). Its host can still
  # be serving live sessions, and the updater still needs its cache.
  ${IfNot} ${isUpdated}
    ${If} $LOCALAPPDATA != ""
      Push $0
      System::Call 'kernel32::GetFileAttributesW(w "$LOCALAPPDATA\${PRODUCT_NAME}") i .r0'
      IntOp $0 $0 & 0x410
      ${If} $0 = 0x10
        Push "$LOCALAPPDATA\${PRODUCT_NAME}\host"
        Call un.RemoveOwnDirectory
        # The folder it was in, only if nothing else is there.
        RMDir "$LOCALAPPDATA\${PRODUCT_NAME}"
      ${EndIf}
      # The updater's cache: the installer keeps a copy of itself there (over 100 MB), and
      # downloaded updates wait there. electron-builder names it after the package.
      Push "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
      Call un.RemoveOwnDirectory
      ClearErrors
      Pop $0
    ${EndIf}
    # The files are removed next, each tried once, and then the entry in the list of installed apps.
    # Remove the program first, trying again for 10 seconds: a process of it can still be ending (the
    # app was started a moment ago to stop its host), or a scanner can have it open. If it stays, stop
    # here, so the entry is still there to uninstall it with.
    removeProgram:
    Push $0
    StrCpy $0 0
    ${Do}
      Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        ${ExitDo}
      ${EndIf}
      IntOp $0 $0 + 1
      Sleep 100
    ${LoopUntil} $0 >= 100
    Pop $0
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      Call un.AskToRetry
      ${IfNot} ${Errors}
        Goto removeProgram
      ${EndIf}
      SetErrorLevel 1
      Abort
    ${EndIf}
    ClearErrors
    # Open at login (Settings > General): the app's entry in the user's list of programs run at
    # sign-in, named by its app ID, and the mark Task Manager keeps of whether it is turned on.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
    # Links to the app, if they are this installation's.
    Push $0
    ReadRegStr $0 HKCU "Software\Classes\oyakata\shell\open\command" ""
    ${If} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
      DeleteRegKey HKCU "Software\Classes\oyakata"
    ${EndIf}
    Pop $0
    ClearErrors
  ${EndIf}
!macroend
