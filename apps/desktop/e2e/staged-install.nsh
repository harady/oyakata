ReadEnvStr $R8 "RUNNER_ENVIRONMENT"
StrCmp $R8 "github-hosted" +2
  Abort
StrCmp $INSTDIR "$LOCALAPPDATA\Programs\oyakata" +2
  Abort
ReadEnvStr $R8 "TRIAL_POINT"
ReadEnvStr $R9 "RUNNER_TEMP"
SetOutPath "$TEMP"
IfFileExists "$appExe" recovered
IfFileExists "$INSTDIR.previous\Oyakata.exe" 0 failedStage
ClearErrors
Rename "$INSTDIR.previous" "$INSTDIR"
IfErrors failedStage
recovered:
IfFileExists "$INSTDIR.previous\*.*" 0 +2
  RMDir /r "$INSTDIR.previous"
IfFileExists "$INSTDIR.previous\*.*" failedStage
IfFileExists "$INSTDIR.next\*.*" 0 newStage
RMDir /r "$INSTDIR.next"
newStage:
ClearErrors
SetOutPath "$INSTDIR.next"
IfErrors failedStage
installPayload:
!insertmacro installApplicationFiles
ReadEnvStr $R8 "TRIAL_POINT"
StrCmp $R8 "control" registration
SetOutPath "$TEMP"
ReadEnvStr $R8 "TRIAL_POINT"
ReadEnvStr $R9 "RUNNER_TEMP"
StrCmp $R8 "incomplete" 0 +2
  Delete "$INSTDIR.next\resources\app.asar"
IfFileExists "$INSTDIR.next\__UNINSTALL__" +2
  Goto failedStage
__VERIFY__
ReadEnvStr $R8 "TRIAL_POINT"
ReadEnvStr $R9 "RUNNER_TEMP"
__MARK1__
ClearErrors
Rename "$INSTDIR" "$INSTDIR.previous"
IfErrors failedStage
__MARK2__
StrCmp $R8 "rollback" 0 +2
  Goto rollBack
ClearErrors
Rename "$INSTDIR.next" "$INSTDIR"
IfErrors rollBack
__MARK3__
SetOutPath "$INSTDIR"
Goto registerNew
rollBack:
Rename "$INSTDIR.previous" "$INSTDIR"
failedStage:
SetErrorLevel 13
Quit
registerNew:
