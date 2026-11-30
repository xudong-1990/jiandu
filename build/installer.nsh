; installer.nsh — 安装器语言选择页的自定义逻辑
;
; electron-builder 配置 displayLanguageSelector: true 会弹出语言选择框，
; 用户选择后 NSIS 的 $LANGUAGE 变量保存对应 LCID：
;   2052 = 简体中文 (SimpChinese)
;   1033 = English (US)
;
; 把语言写入安装目录的 install-language.txt，供主进程首次启动时读取为默认界面语言。
; 仅在全新安装（尚无用户偏好设置）时生效；用户后续在偏好设置里改语言则完全覆盖。

!macro customInstall
  ; $LANGUAGE 是十进制 LCID，写入安装目录供主进程读取
  FileOpen $0 "$INSTDIR\install-language.txt" w
  ${If} $LANGUAGE == 2052
    FileWrite $0 "zh-CN"
  ${ElseIf} $LANGUAGE == 1033
    FileWrite $0 "en-US"
  ${Else}
    FileWrite $0 "en-US"
  ${EndIf}
  FileClose $0
!macroend

!macro customUnInstall
  Delete "$INSTDIR\install-language.txt"
!macroend
