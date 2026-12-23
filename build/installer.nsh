; Libera o Peagate no Firewall do Windows, só para a rede do Radmin (26.x.x.x).
; Sem isso os amigos não conseguem conectar. Pede permissão de administrador uma
; única vez: nas atualizações (silenciosas) a regra já existe e nada é perguntado.
; Se a pessoa recusar, o próprio Windows pergunta quando o app abrir.
!macro customInstall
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
