; 安装向导：检测有没有装过、选安装路径、选要不要桌面快捷方式。
; electron-builder 自带的页面做不到“检测到旧版本后让人选”，所以自己画一页，其余步骤沿用它的脚本。

!include LogicLib.nsh
!include FileFunc.nsh
!include WordFunc.nsh

; 图片按两倍大小画的，缩放后在高分屏上才清楚
!define MUI_HEADERIMAGE_BITMAP_STRETCH "AspectFitHeight"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH "FitControl"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP_STRETCH "FitControl"

!ifndef BUILD_UNINSTALLER
  !define MUI_FINISHPAGE_TITLE "${PRODUCT_NAME} 装好了"
  !define MUI_FINISHPAGE_TEXT "可以从开始菜单打开$orLink。$\r$\n$\r$\n以后要卸载，在 Windows 设置的“应用”里找 ${PRODUCT_NAME}，音乐库和收藏会留着。"
!else
  !define MUI_WELCOMEPAGE_TITLE "卸载 ${PRODUCT_NAME}"
  !define MUI_WELCOMEPAGE_TEXT "点“下一步”会移除程序和快捷方式。$\r$\n$\r$\n音乐库、收藏、译文、生词本和设置会留在电脑上，以后重新安装还能接着用。"
  !define MUI_FINISHPAGE_TITLE "${PRODUCT_NAME} 已经卸载"
  !define MUI_FINISHPAGE_TEXT "音乐库和设置还留着。$\r$\n$\r$\n如果想全部删掉，再删除这个文件夹：$\r$\n$dataDir"
!endif

!ifndef BUILD_UNINSTALLER
  Var oldDir      ; 已经装好的位置，没装过就是空
  Var oldVersion
  Var oldName     ; 已经装好的那一版叫什么。0.5.0 和更早叫“AI教唱”，程序和快捷方式都用这个名字
  Var wantLink    ; 1 = 要桌面快捷方式
  Var orLink      ; 装完那一页的话：有桌面图标时才提桌面图标
  Var uiOver
  Var uiMove
  Var uiPath
  Var uiBrowse
  Var uiSpace
  Var uiLink
!else
  Var dataDir     ; 音乐库所在的文件夹
!endif

!macro customHeader
  ; 默认的宋体在高分屏上很难看
  SetFont /LANG=2052 "Microsoft YaHei UI" 9

  !ifdef BUILD_UNINSTALLER
    ; 删掉文件夹 $R0 里符合 $R1 的文件。软件刚退出时文件可能还删不掉，但能改名：
    ; 先挪进 ~old，软件下次启动时会清理
    Function un.sweep
      FindFirst $R2 $R3 "$R0\$R1"
      ${DoWhile} $R3 != ""
        ${IfNot} ${FileExists} "$R0\$R3\*.*"
          ClearErrors
          Delete "$R0\$R3"
          ${If} ${Errors}
            CreateDirectory "$INSTDIR\~old"
            IntOp $R4 $R4 + 1
            Rename "$R0\$R3" "$INSTDIR\~old\$R5-$R4.tmp"
          ${EndIf}
        ${EndIf}
        FindNext $R2 $R3
      ${Loop}
      FindClose $R2
      ClearErrors
    FunctionEnd
  !endif
!macroend

!macro customInit
  ReadRegStr $oldDir HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $oldVersion HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ReadRegStr $oldName HKCU "${INSTALL_REGISTRY_KEY}" ShortcutName
  ${If} $oldName == ""
    StrCpy $oldName "${SHORTCUT_NAME}"
  ${EndIf}
  ${IfNot} ${FileExists} "$oldDir\$oldName.exe"
    StrCpy $oldDir "" ; 文件夹被手动删掉了，当作没装过
  ${EndIf}
  ; 重新安装时照旧：以前删掉了桌面图标，就不再塞一个回去
  StrCpy $wantLink 1
  ${If} $oldDir != ""
  ${AndIfNot} ${FileExists} "$DESKTOP\$oldName.lnk"
    StrCpy $wantLink 0
  ${EndIf}
  ${If} ${isNoDesktopShortcut}
    StrCpy $wantLink 0
  ${EndIf}
  Call defaultDir
!macroend

!macro customUnInit
  StrCpy $dataDir "$APPDATA\${PRODUCT_NAME}"
  ${IfNot} ${FileExists} "$dataDir\library.db"
  ${AndIf} ${FileExists} "$APPDATA\AI教唱\library.db"
    StrCpy $dataDir "$APPDATA\AI教唱" ; 改名以前就装了的，数据一直在这里
  ${EndIf}
!macroend

; 软件还开着就先关掉。默认做法是直接结束进程；这里先正常关闭，4 秒还没退出才强制结束。
; 已经退出、只是 Windows 还没收走的进程不算（HasExited）
!define PS_FIND `$$d = $$env:AIJC_DIR + '\'; $$p = @(Get-Process | Where-Object { $$_.Path -and $$_.Path.StartsWith($$d, 'OrdinalIgnoreCase') -and !$$_.HasExited });`
!macro closeIn DIR NAME
  ${If} ${FileExists} "${DIR}\${NAME}.exe"
    System::Call 'kernel32::SetEnvironmentVariable(t "AIJC_DIR", t "${DIR}")'
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "${PS_FIND} if ($$p.Count) { exit 9 }; exit 0"`
    Pop $R0
    ${If} $R0 == 9
      ${IfNot} ${Silent}
        ${If} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONINFORMATION "${NAME} 正开着。点“确定”会先关掉它再继续，数据不会丢。" IDCANCEL`
          Quit
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ${Do}
      nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "${PS_FIND} $$p | ForEach-Object { [void]$$_.CloseMainWindow() }; for ($$i = 0; $$i -lt 60; $$i++) { if ($$i -eq 16) { $$p | Stop-Process -Force -ErrorAction SilentlyContinue }; if (!@($$p | Where-Object { !$$_.HasExited }).Count) { exit 0 }; Start-Sleep -Milliseconds 250 }; exit 9"`
      Pop $R0
      ${If} $R0 != 9
        ${Break} ; 关好了；或者 PowerShell 用不了，那就直接往下装，文件占用时后面还会再试
      ${EndIf}
      ${If} ${Silent}
      ${OrIf} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${NAME} 还没有完全关闭。请等几秒再点“重试”。" IDCANCEL`
        SetErrorLevel 2
        Quit
      ${EndIf}
    ${Loop}
  ${EndIf}
!macroend
!macro customCheckAppRunning
  ; 安装程序是 32 位的，默认会打开 32 位 PowerShell，看不到 64 位软件的路径
  ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    StrCpy $PowerShellPath "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
  !insertmacro closeIn "$INSTDIR" "${PRODUCT_FILENAME}"
  !ifndef BUILD_UNINSTALLER
    ${If} $oldDir != ""
    ${AndIf} "$oldDir\$oldName" != "$INSTDIR\${PRODUCT_FILENAME}"
      !insertmacro closeIn "$oldDir" "$oldName"
    ${EndIf}
  !endif
!macroend

; 只装给当前用户，不需要管理员权限，所以跳过“为谁安装”那一页
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customPageAfterChangeDir
  Function defaultDir
    !insertmacro GetDParameter $R0
    ${If} $R0 != ""
      StrCpy $INSTDIR $R0
    ${ElseIf} $oldDir != ""
      StrCpy $INSTDIR $oldDir
    ${Else}
      ${GetParent} $INSTDIR $R1 ; 系统给的“用户程序”文件夹
      StrCpy $INSTDIR "$R1\${PRODUCT_FILENAME}"
    ${EndIf}
  FunctionEnd

  ; $R0 = 文件夹。结果放 $R1：0 = 没有或是空的，1 = 是本软件的文件夹，2 = 里面有别的东西
  Function lookInto
    StrCpy $R1 0
    ${If} ${FileExists} "$R0\${APP_EXECUTABLE_FILENAME}"
    ${OrIf} ${FileExists} "$R0\$oldName.exe"
      StrCpy $R1 1
      Return
    ${EndIf}
    FindFirst $R2 $R3 "$R0\*.*"
    ${DoWhile} $R3 != ""
      ${If} $R3 != "."
      ${AndIf} $R3 != ".."
        StrCpy $R1 2
      ${EndIf}
      FindNext $R2 $R3
    ${Loop}
    FindClose $R2
  FunctionEnd

  ; 选中的文件夹里有别的东西（比如 D:\ 或 D:\软件）时，在里面新建一个本软件的文件夹
  Function tidyPath
    ${DoWhile} $R0 != ""
      StrCpy $R1 $R0 1 -1
      ${If} $R1 != "\"
      ${AndIf} $R1 != " "
        ${Break}
      ${EndIf}
      StrCpy $R0 $R0 -1
    ${Loop}
    StrCpy $R1 $R0 1 -1
    ${If} $R1 == ":"
      StrCpy $R0 "$R0\${PRODUCT_FILENAME}"
      Return
    ${EndIf}
    Call lookInto
    ${If} $R1 == 2
      StrCpy $R0 "$R0\${PRODUCT_FILENAME}"
    ${EndIf}
  FunctionEnd

  Function showSpace
    ${NSD_GetText} $uiPath $R0
    StrCpy $R1 $R0 1
    ClearErrors
    ${DriveSpace} "$R1:\" "/D=F /S=M" $R2
    ${If} ${Errors}
      ${NSD_SetText} $uiSpace "找不到这个磁盘"
      Return
    ${EndIf}
    IntOp $R3 ${APP_64_UNPACKED_SIZE} / 1024
    ${If} $R2 >= 10240
      IntOp $R2 $R2 / 1024
      ${NSD_SetText} $uiSpace "需要 $R3 MB，$R1 盘还剩 $R2 GB"
    ${Else}
      ${NSD_SetText} $uiSpace "需要 $R3 MB，$R1 盘还剩 $R2 MB"
    ${EndIf}
  FunctionEnd

  Function onPath
    Pop $R9
    Call showSpace
  FunctionEnd

  ; 打开系统的文件夹窗口，从“此电脑”开始，所有磁盘一眼就能看到。选中的放 $R0，取消就是空的。
  ; NSIS 自带的是老式树形窗口，一打开停在 C 盘深处，要翻很久才找得到别的盘
  Function pickFolder
    StrCpy $R0 ""
    System::Call 'ole32::CoCreateInstance(g "{DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7}", p 0, i 1, g "{D57C7288-D4AD-4768-BE02-9D969532D960}", *p .R1) i.R2' ; IFileOpenDialog
    ${If} $R2 <> 0
      nsDialogs::SelectFolderDialog "选择安装位置" ""
      Pop $R0
      ${If} $R0 == error
        StrCpy $R0 ""
      ${EndIf}
      Return
    ${EndIf}
    System::Call '$R1->9(i 0x868) i' ; SetOptions：只选文件夹，而且要是真实存在的
    System::Call '$R1->17(w "选择安装位置") i' ; SetTitle
    System::Call 'shell32::SHCreateItemFromParsingName(w "::{20D04FE0-3AEA-1069-A2D8-08002B30309D}", p 0, g "{43826D1E-E718-42EE-BC55-A1E261C37BFE}", *p .R3) i.R2' ; 此电脑
    ${If} $R2 = 0
      System::Call '$R1->12(p R3) i' ; SetFolder
      System::Call '$R3->2() i' ; Release，下同
    ${EndIf}
    System::Call '$R1->3(p $HWNDPARENT) i.R2' ; Show
    ${If} $R2 = 0
      System::Call '$R1->20(*p .R3) i.R2' ; GetResult
      ${If} $R2 = 0
        System::Call '$R3->5(i 0x80058000, *p .R4) i.R2' ; GetDisplayName：完整路径
        ${If} $R2 = 0
          System::Call 'kernel32::lstrcpynW(w .R0, p R4, i ${NSIS_MAX_STRLEN})'
          System::Call 'ole32::CoTaskMemFree(p R4)'
        ${EndIf}
        System::Call '$R3->2() i'
      ${EndIf}
    ${EndIf}
    System::Call '$R1->2() i'
  FunctionEnd

  Function onBrowse
    Pop $R9
    Call pickFolder
    ${If} $R0 == ""
      Return
    ${EndIf}
    Call tidyPath
    ${If} $oldDir != ""
    ${AndIf} $R0 != $oldDir
      ${NSD_Uncheck} $uiOver ; 选了新位置，就是要换个位置安装
      ${NSD_Check} $uiMove
      EnableWindow $uiPath 1
    ${EndIf}
    ${NSD_SetText} $uiPath $R0
  FunctionEnd

  Function onMode
    Pop $R9
    ${NSD_GetState} $uiOver $R0
    ${If} $R0 == ${BST_CHECKED}
      ${NSD_SetText} $uiPath $oldDir
      EnableWindow $uiPath 0
    ${Else}
      EnableWindow $uiPath 1
    ${EndIf}
  FunctionEnd

  Function setupShow
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    Call defaultDir
    ${If} $oldDir != ""
      !insertmacro MUI_HEADER_TEXT "已经装过 $oldName" "可以直接覆盖，也可以换个位置安装。"
    ${Else}
      !insertmacro MUI_HEADER_TEXT "安装 ${PRODUCT_NAME}" "选好位置，点“安装”就开始。"
    ${EndIf}
    nsDialogs::Create 1018
    Pop $R0
    GetDlgItem $R0 $HWNDPARENT 3 ; 这是第一页，不需要“上一步”
    ShowWindow $R0 ${SW_HIDE}
    StrCpy $R5 0 ; 下一行的纵坐标

    ${If} $oldDir != ""
      ${VersionCompare} "$oldVersion" "${VERSION}" $R1
      ${If} $R1 == 1
        StrCpy $R2 "检测到已经安装了更新的 $oldVersion，继续会换成 ${VERSION}。"
      ${ElseIf} $R1 == 0
        StrCpy $R2 "检测到已经安装了同样的版本 $oldVersion。"
      ${Else}
        StrCpy $R2 "检测到已经安装了 $oldVersion，这次会更新到 ${VERSION}。"
      ${EndIf}
      ${If} $oldName != "${SHORTCUT_NAME}"
        StrCpy $R2 "检测到已经安装了 $oldName $oldVersion。软件改名了，这次会换成 ${PRODUCT_NAME} ${VERSION}。"
      ${EndIf}
      ${NSD_CreateLabel} 0 0 100% 10u "$R2"
      Pop $R0
      ${NSD_CreateRadioButton} 0 15u 100% 11u "覆盖安装，装在原来的位置（推荐）"
      Pop $uiOver
      ${NSD_OnClick} $uiOver onMode
      ${NSD_CreateRadioButton} 0 28u 100% 11u "换个位置安装，原来位置的程序会移走"
      Pop $uiMove
      ${NSD_OnClick} $uiMove onMode
      ${NSD_CreateLabel} 0 43u 100% 10u "两种方式都会保留音乐库、收藏、译文、生词本和 AI 接口设置。"
      Pop $R0
      SetCtlColors $R0 0x2F7D32 transparent
      StrCpy $R5 60
    ${EndIf}

    ${NSD_CreateLabel} 0 $R5u 100% 10u "安装位置"
    Pop $R0
    IntOp $R5 $R5 + 12
    ${NSD_CreateDirRequest} 0 $R5u 236u 13u "$INSTDIR"
    Pop $uiPath
    ${NSD_OnChange} $uiPath onPath
    ${NSD_CreateBrowseButton} 242u $R5u 58u 13u "浏览…"
    Pop $uiBrowse
    ${NSD_OnClick} $uiBrowse onBrowse
    IntOp $R5 $R5 + 17
    ${NSD_CreateLabel} 0 $R5u 100% 10u ""
    Pop $uiSpace
    SetCtlColors $uiSpace 0x6B6F76 transparent
    IntOp $R5 $R5 + 17
    ${NSD_CreateCheckbox} 0 $R5u 100% 11u "创建桌面快捷方式"
    Pop $uiLink
    ${NSD_SetState} $uiLink $wantLink
    ${If} $oldDir == ""
      IntOp $R5 $R5 + 20
      ${NSD_CreateLabel} 0 $R5u 100% 20u "只安装给当前用户，不需要管理员权限。开始菜单里会自动加上 ${PRODUCT_NAME}。"
      Pop $R0
      SetCtlColors $R0 0x6B6F76 transparent
    ${Else}
      ${If} $INSTDIR == $oldDir
        ${NSD_Check} $uiOver
        EnableWindow $uiPath 0 ; “浏览”留着能点：选了别的位置会自动切到“换个位置安装”
      ${Else}
        ${NSD_Check} $uiMove
      ${EndIf}
    ${EndIf}
    Call showSpace
    nsDialogs::Show
  FunctionEnd

  Function setupLeave
    ${NSD_GetState} $uiLink $wantLink
    ${NSD_GetText} $uiPath $R0
    ${If} $oldDir != ""
      ${NSD_GetState} $uiOver $R1
      ${If} $R1 == ${BST_CHECKED}
        StrCpy $INSTDIR $oldDir
        Return
      ${EndIf}
    ${EndIf}
    StrCpy $R1 $R0 2 1
    ${If} $R1 != ":\"
      MessageBox MB_OK|MB_ICONEXCLAMATION "请填完整的文件夹路径，例如 D:\${PRODUCT_FILENAME}。"
      Abort
    ${EndIf}
    Call tidyPath
    ${NSD_SetText} $uiPath $R0
    Call lookInto
    ${If} $R1 == 2
      ; 卸载时要清空安装文件夹，不能和别的文件混在一起
      MessageBox MB_OK|MB_ICONEXCLAMATION "$R0$\r$\n$\r$\n这个文件夹里已经有别的文件，请换一个。"
      Abort
    ${EndIf}
    ; 先试写一个文件：C:\Program Files 这类位置需要管理员权限
    StrCpy $R4 0
    ${IfNot} ${FileExists} "$R0\*.*"
      StrCpy $R4 1
    ${EndIf}
    ClearErrors
    CreateDirectory "$R0"
    FileOpen $R2 "$R0\~write.tmp" w
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$R0$\r$\n$\r$\n不能写入这个位置，可能需要管理员权限。请换一个文件夹。"
      Abort
    ${EndIf}
    FileClose $R2
    Delete "$R0\~write.tmp"
    ${If} $R4 == 1
      RMDir "$R0"
    ${EndIf}
    StrCpy $INSTDIR $R0
  FunctionEnd

  Page custom setupShow setupLeave
!macroend

; 桌面快捷方式由上面的勾选决定，不用 electron-builder 自带的那一套
!macro customInstall
  ${If} $oldName != "${SHORTCUT_NAME}"
    ; 改名以前的图标：给它改名而不是删掉重建，在桌面上的位置才不会变
    Rename "$DESKTOP\$oldName.lnk" "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Delete "$DESKTOP\$oldName.lnk"
    ClearErrors
  ${EndIf}
  ${If} $wantLink == 1
    CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$DESKTOP\${SHORTCUT_NAME}.lnk" "${APP_ID}"
    StrCpy $orLink "，或双击桌面图标"
  ${Else}
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${EndIf}
  ; electron-builder 会为自动更新存一份安装包，这里用不到，白占 145 MB
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $R0
  RMDir "$R0"
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    WinShell::UninstShortcut "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${EndIf}
!macroend

; 只删自己装进去的文件。默认做法是清空整个文件夹，用户放在里面的歌也会没掉
!macro customRemoveFiles
  SetOutPath $TEMP
  RMDir /r "$INSTDIR\~old"
  System::Call 'kernel32::GetTickCount()i.R5'
  !insertmacro sweep "$INSTDIR\resources\sherpa" "*.*"
  !insertmacro sweep "$INSTDIR\resources" "*.*"
  !insertmacro sweep "$INSTDIR\locales" "*.*"
  !insertmacro sweep "$INSTDIR" "*.dll"
  !insertmacro sweep "$INSTDIR" "*.pak"
  !insertmacro sweep "$INSTDIR" "*.bin"
  !insertmacro sweep "$INSTDIR" "*.exe"
  !insertmacro sweep "$INSTDIR" "icudtl.dat"
  !insertmacro sweep "$INSTDIR" "vk_swiftshader_icd.json"
  !insertmacro sweep "$INSTDIR" "LICENSE*"
  !insertmacro sweep "$INSTDIR" "version"
  !insertmacro sweep "$INSTDIR" "uninstallerIcon.ico"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\Dictionaries"
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    SetErrorLevel 2 ; 文件挪不走。安装程序看到 2 会过一秒再试
    Quit
  ${EndIf}
  RMDir /r "$INSTDIR\~old"
  ${IfNot} ${isUpdated}
    ; 刚关掉软件就卸载时，系统还没放开这些文件，最多等 15 秒
    ${For} $R6 1 15
      ${IfNot} ${FileExists} "$INSTDIR\~old\*.*"
        ${ExitFor}
      ${EndIf}
      Sleep 1000
      RMDir /r "$INSTDIR\~old"
    ${Next}
  ${EndIf}
  RMDir "$INSTDIR"
!macroend
!macro sweep DIR MASK
  StrCpy $R0 "${DIR}"
  StrCpy $R1 "${MASK}"
  Call un.sweep
!macroend
