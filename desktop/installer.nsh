; Adds NotaCAD to "Open with" for the file types it reads. It never makes itself the default,
; so double-clicking keeps opening whatever the person already uses.
!macro NOTACAD_EACH_TYPE ACTION
  !insertmacro ${ACTION} ".dwg"
  !insertmacro ${ACTION} ".dxf"
  !insertmacro ${ACTION} ".ifc"
  !insertmacro ${ACTION} ".rvt"
  !insertmacro ${ACTION} ".rfa"
  !insertmacro ${ACTION} ".step"
  !insertmacro ${ACTION} ".stp"
  !insertmacro ${ACTION} ".iges"
  !insertmacro ${ACTION} ".igs"
  !insertmacro ${ACTION} ".stl"
  !insertmacro ${ACTION} ".glb"
!macroend

!macro NOTACAD_ADD EXT
  WriteRegStr SHCTX "Software\Classes\${EXT}\OpenWithProgids" "NotaCAD.File" ""
  WriteRegStr SHCTX "Software\Classes\Applications\NotaCAD.exe\SupportedTypes" "${EXT}" ""
!macroend

!macro NOTACAD_REMOVE EXT
  DeleteRegValue SHCTX "Software\Classes\${EXT}\OpenWithProgids" "NotaCAD.File"
  DeleteRegKey /ifempty SHCTX "Software\Classes\${EXT}\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\${EXT}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\NotaCAD.File" "" "CAD or BIM file"
  WriteRegStr SHCTX "Software\Classes\NotaCAD.File\DefaultIcon" "" "$INSTDIR\NotaCAD.exe,0"
  WriteRegStr SHCTX "Software\Classes\NotaCAD.File\shell\open\command" "" '"$INSTDIR\NotaCAD.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\Applications\NotaCAD.exe\shell\open\command" "" '"$INSTDIR\NotaCAD.exe" "%1"'
  !insertmacro NOTACAD_EACH_TYPE NOTACAD_ADD
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro NOTACAD_EACH_TYPE NOTACAD_REMOVE
  DeleteRegKey SHCTX "Software\Classes\NotaCAD.File"
  DeleteRegKey SHCTX "Software\Classes\Applications\NotaCAD.exe"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
