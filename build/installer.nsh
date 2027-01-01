; Electron Builder adds this file to the installer and uninstaller by itself.

; Windows 11 brightens games on HDR screens ("Auto HDR"). It goes by file name and takes any Kuro.exe
; for a game, which turned the dark interface grey and its purple pink. This is the switch Windows has
; for a single program under System > Display > Graphics.
!define GRAPHICS_CHOICES "Software\Microsoft\DirectX\UserGpuPreferences"

!macro customInstall
  ; A choice made there earlier is kept.
  Push $R0
  ReadRegStr $R0 HKCU "${GRAPHICS_CHOICES}" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${if} $R0 == ""
    WriteRegStr HKCU "${GRAPHICS_CHOICES}" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "AutoHDREnable=0;"
  ${endIf}
  Pop $R0

  ; The installer has just stored a copy of itself, which makes the downloads of automatic updates
  ; smaller. Without an update feed it only takes up space. Remove this line once there is one.
  RMDir /r "$LOCALAPPDATA\kuro-updater"
!macroend

!macro customUnInstall
  ; Installing a newer version also runs the old uninstaller, and must keep "start with Windows"
  ; and the graphics choice.
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "${GRAPHICS_CHOICES}" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    RMDir /r "$LOCALAPPDATA\kuro-updater"

    ; The value holds a command line, normally with the program in quotes. Another copy of Kuro may
    ; have written it, so only an entry that starts something in this folder is removed.
    ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    StrCpy $R1 $R0 1
    ${if} $R1 == '"'
      StrCpy $R0 $R0 "" 1
    ${endIf}
    StrLen $R1 "$INSTDIR\"
    StrCpy $R0 $R0 $R1
    ${if} $R0 == "$INSTDIR\"
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
    ${endIf}
  ${endIf}
!macroend
