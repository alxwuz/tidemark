; The Windows installer. It uses the same folder and names as the older
; Tidemark, so it replaces it. Run by bundle-win.ps1.
Unicode true
!include MUI2.nsh
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tidemark"
Name "Tidemark"
OutFile "..\out\Tidemark_${VERSION}_x64-setup.exe"
InstallDir "$LOCALAPPDATA\Tidemark"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\tidemark.exe"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section
  ; An open app would keep its file from being replaced. This asks it to quit.
  nsExec::Exec 'taskkill /IM tidemark.exe'
  Sleep 1500
  nsExec::Exec 'taskkill /F /IM tidemark.exe'
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File "..\out\Tidemark\tidemark.exe"
  File /r "..\out\Tidemark\resources"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Tidemark.lnk" "$INSTDIR\tidemark.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Tidemark"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\tidemark.exe"
  WriteRegStr HKCU "${KEY}" "Publisher" "Tidemark"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

; Tasks, settings and backgrounds stay where they are.
Section Uninstall
  nsExec::Exec 'taskkill /F /IM tidemark.exe'
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\tidemark.exe"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\Tidemark.lnk"
  Delete "$DESKTOP\Tidemark.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
