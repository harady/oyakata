!include "LogicLib.nsh"

!ifdef BUILD_UNINSTALLER
  # Remove host copies without following reparse points, including junctions and symbolic links.
  Function un.RemoveSessionHostDirectory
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
              Call un.RemoveSessionHostDirectory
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

!macro customUnInstall
  # Updates run the old uninstaller. Its host can still be serving live sessions.
  ${IfNot} ${isUpdated}
    ${If} $LOCALAPPDATA != ""
      Push $0
      System::Call 'kernel32::GetFileAttributesW(w "$LOCALAPPDATA\${PRODUCT_NAME}") i .r0'
      IntOp $0 $0 & 0x410
      ${If} $0 = 0x10
        Push "$LOCALAPPDATA\${PRODUCT_NAME}\host"
        Call un.RemoveSessionHostDirectory
      ${EndIf}
      ClearErrors
      Pop $0
    ${EndIf}
  ${EndIf}
!macroend
