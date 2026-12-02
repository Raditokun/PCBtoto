!macro NSIS_HOOK_POSTINSTALL
  CreateShortCut "$DESKTOP\Ohmwork Circuit Studio.lnk" "$INSTDIR\ohmwork.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$DESKTOP\Ohmwork Circuit Studio.lnk"
!macroend
