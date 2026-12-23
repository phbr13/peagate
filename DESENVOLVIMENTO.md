# Desenvolver o Peagate

Para quem vai mexer no código. Se você só quer usar o programa, veja o [README](README.md).

## Rodar e gerar o instalador
- `npm install` e depois `npm start`
- `npm run build` gera o instalador em `dist/Peagate-Setup.exe`, sem publicar

## Onde fica cada coisa
- `main.js`: abre a janela e liga as partes do programa.
- `src/`: o programa.
  - `server.js`: páginas, pedidos da janela e conexões de quem assiste.
  - `discovery.js`: avisa os amigos e descobre quem está no ar.
  - `store.js`: amigos e whitelist, gravados na pasta de dados do usuário.
  - `sources.js`: monitores e janelas. `capture.js`: som do PC.
  - `net.js`: endereços. `state.js`: porta, token e se está no ar. `updater.js`: versões novas.
- `ui/`: o que aparece na tela.
  - `host.html` e `host.css`: a janela do app. `js/`: um arquivo por assunto, carregados em ordem.
  - `viewer.html`: a página de quem assiste.
- `sounds/`: um som por aviso.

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
