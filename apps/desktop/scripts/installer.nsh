!include "LogicLib.nsh"

!ifdef BUILD_UNINSTALLER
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
          # Open with DELETE access and allow sharing. This does not change the file.
          System::Call 'kernel32::CreateFileW(w "$0\$2\oyakata-host.exe", i 0x10000, i 7, p 0, i 3, i 0, p 0) p .r3'
          ${If} $3 = -1
            FindClose $1
            SetErrors
            Return
          ${EndIf}
          System::Call 'kernel32::CloseHandle(p r3)'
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
  MessageBox MB_OK|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDOK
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
    # The files are removed next, each tried once. The app was started a moment ago to stop its host,
    # and Windows keeps a program's file in use until the last process of it is gone: wait for that (10
    # seconds at most), or the program would stay with nothing left to remove it. Asking to write tells
    # it (error 32: in use) and changes nothing.
    Push $0
    Push $1
    Push $2
    StrCpy $2 0
    ${Do}
      System::Call 'kernel32::CreateFileW(w "$INSTDIR\${APP_EXECUTABLE_FILENAME}", i 2, i 7, p 0, i 3, i 0, p 0) p .r0 ?e'
      Pop $1
      ${If} $0 <> -1
        System::Call 'kernel32::CloseHandle(p r0)'
        ${ExitDo}
      ${EndIf}
      ${If} $1 <> 32
        ${ExitDo}
      ${EndIf}
      Sleep 100
      IntOp $2 $2 + 1
    ${LoopUntil} $2 >= 100
    Pop $2
    Pop $1
    Pop $0
    # Open at login (Settings > General): the app's entry in the user's list of programs run at
    # sign-in, named by its app ID, and the mark Task Manager keeps of whether it is turned on.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
    ClearErrors
  ${EndIf}
!macroend
