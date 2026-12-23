# Peagate

Compartilhamento de tela entre amigos pela Radmin VPN.

## Desenvolver
- `npm install` e depois `npm start`
- `npm run build` gera o instalador em `dist/Peagate-Setup.exe`, sem publicar

## Lançar uma atualização
1. Aumente `version` no `package.json` (ex.: `0.3.0` para `0.3.1`). Sem isso ninguém é avisado.
2. Faça commit e `git push`.
3. Rode `npm run release` (usa o login do `gh`).

Isso cria a Release em `phbr13/peagate`. O repositório precisa ser público.
Os apps instalados verificam ao abrir e a cada 4 horas.

Link fixo para mandar às pessoas:
https://github.com/phbr13/peagate/releases/latest/download/Peagate-Setup.exe

## audiocap.exe
Só precisa recompilar se mudar o `audiocap.cpp`. No MSYS2 (MinGW64):
`g++ -O2 -s -static -o audiocap.exe audiocap.cpp -lole32 -luuid`
