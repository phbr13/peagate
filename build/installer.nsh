; Tela inicial com a opção de atalho na área de trabalho. As atualizações são
; silenciosas: não passam por aqui e mantêm o que a pessoa escolheu.
!ifndef BUILD_UNINSTALLER
  !include LogicLib.nsh
  !include nsDialogs.nsh

  Var desktopCheckbox
  Var wantDesktop ; vazio = a tela não apareceu

  Page custom desktopPage desktopPageLeave
!endif

; o electron-builder insere este macro depois de definir os nomes usados aqui
!macro customHeader
!ifndef BUILD_UNINSTALLER
  Function desktopPage
    !insertmacro MUI_HEADER_TEXT "Instalar o Peagate" "Compartilhe sua tela com seus amigos."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 10u 100% 24u "O Peagate será instalado neste computador. Clique em Instalar para continuar."
    Pop $0
    ${NSD_CreateCheckbox} 0 44u 100% 12u "Adicionar atalho na área de trabalho"
    Pop $desktopCheckbox
    ; reinstalando: respeita quem já tinha tirado o atalho
    ${If} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
    ${OrIfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ${NSD_Check} $desktopCheckbox
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function desktopPageLeave
    ${NSD_GetState} $desktopCheckbox $wantDesktop
  FunctionEnd
!endif
!macroend

; Libera o Peagate no Firewall do Windows, só para a rede do Radmin (26.x.x.x).
; Sem isso os amigos não conseguem conectar. Pede permissão de administrador uma
; única vez: nas atualizações (silenciosas) a regra já existe e nada é perguntado.
; Se a pessoa recusar, o próprio Windows pergunta quando o app abrir.
!macro customInstall
  ${if} $wantDesktop == ${BST_CHECKED}
  ${andIfNot} ${FileExists} "$newDesktopLink"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${elseif} $wantDesktop == ${BST_UNCHECKED}
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
  ${endIf}

  ${ifNot} ${Silent}
    nsExec::Exec 'netsh advfirewall firewall show rule name="Peagate (Radmin VPN)"'
    Pop $0
    ${if} $0 != 0
      ExecShellWait "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall add rule name="Peagate (Radmin VPN)" dir=in action=allow program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" remoteip=26.0.0.0/8 profile=any enable=yes' SW_HIDE
    ${endIf}
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
  ${andIfNot} ${Silent}
    nsExec::Exec 'netsh advfirewall firewall show rule name="Peagate (Radmin VPN)"'
    Pop $0
    ${if} $0 == 0
      ExecShellWait "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall delete rule name="Peagate (Radmin VPN)"' SW_HIDE
    ${endIf}
  ${endIf}
!macroend
