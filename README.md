<div align="center">

<img src="logo.png" width="110" alt="">

# Peagate

**Mostre a sua tela para os seus amigos, direto pelo Radmin VPN**

[**Baixar para Windows**](https://github.com/phbr13/peagate/releases/latest/download/Peagate-Setup.exe) · [Passo a passo](#passo-a-passo) · [Problemas comuns](#problemas-comuns) · [Como funciona](#como-funciona-por-dentro) · [Contribuir](#como-contribuir)

<img src="docs/transmitir.png" width="820" alt="Peagate transmitindo uma tela, com dois amigos assistindo">

</div>

## O que é

Sabe aquela partida que todo mundo precisava ter visto? O filme que só tem graça com a turma? A noite em que cada um está na sua casa, mas ninguém quer ficar sozinho?

**Abra o portão.** Com o Peagate, os seus amigos veem a sua tela como se estivessem sentados do seu lado.

- **Chame com um link.** Quem recebe abre no navegador e já está dentro, sem instalar o Peagate.
- **O portão é seu.** Deixe entrar qualquer um com o link ou só os amigos que você escolher.
- **Todo mundo no ar.** Veja quais amigos estão transmitindo e entre na tela deles com um clique.
- **Feito para assistir em chamada.** O áudio do Discord fica de fora, então ninguém ouve a própria voz de volta.
- **Bonito de ver.** Até 120 quadros por segundo e 40 Mbps, para o jogo parecer jogo.
- **Só entre vocês.** Sem conta, sem anúncio e sem a sua tela passar por um servidor do Peagate.

E é gratuito.

## O que você precisa

- Um PC com Windows 10 ou 11, de 64 bits.
- O [Radmin VPN](https://www.radmin-vpn.com/), que é gratuito. **Quem transmite e quem assiste precisam dele.**

O Radmin VPN coloca o seu PC e os dos seus amigos em uma mesma rede particular, como se estivessem na mesma casa. É por ela que o Peagate envia a sua tela.

## Passo a passo

### 1. Prepare o Radmin VPN

Todos instalam o Radmin VPN. Depois, uma pessoa cria a rede e as outras entram nela. Só é preciso fazer isso uma vez.

#### Todos: instalar e ligar

Baixe o programa no [site do Radmin VPN](https://www.radmin-vpn.com/), instale e abra.

<img src="docs/radmin-ligado.png" width="460" alt="Janela do Radmin VPN com o botão de ligar e o IP marcados">

1. Este botão precisa estar em **ON**. Se não estiver, clique nele.
2. Este é o seu IP no Radmin VPN. Ele sempre começa com 26.

#### O menu Rede

<img src="docs/radmin-menu.png" width="480" alt="Menu Rede do Radmin VPN aberto, com Criar rede e Conectar à rede marcados">

1. Clique em **Rede**.
2. Quem vai criar a rede clica em **Criar rede**.
3. Quem vai entrar em uma rede que já existe clica em **Conectar à rede**.

#### Quem cria a rede

<img src="docs/radmin-criar.png" width="480" alt="Janela Criar rede, com os campos e o botão Criar marcados">

1. Invente um nome e uma senha, e repita a senha.
2. Clique em **Criar**.

Depois, mande o nome e a senha para os seus amigos.

#### Quem entra na rede

<img src="docs/radmin-entrar.png" width="480" alt="Janela Entrar na rede, com a aba Rede privada, os campos e o botão Entrar marcados">

1. Deixe em **Rede privada**.
2. Digite o nome e a senha que você recebeu.
3. Clique em **Entrar**.

Pronto: os amigos aparecem na lista do Radmin VPN.

### 2. Instale o Peagate

1. Baixe o [instalador do Peagate](https://github.com/phbr13/peagate/releases/latest/download/Peagate-Setup.exe) e abra.
2. Se o Windows mostrar um aviso azul dizendo que protegeu o seu PC, clique em **Mais informações** e em **Executar assim mesmo**. Ele aparece porque o instalador não tem assinatura digital, que é paga.
3. Na tela do instalador:

   <img src="docs/instalador.png" width="460" alt="Instalador do Peagate, com o atalho e o botão Instalar marcados">

   1. Escolha se quer um atalho na área de trabalho.
   2. Clique em **Instalar**.
4. Quando o Windows pedir permissão, aceite. Ela libera o Peagate no firewall, só para a rede do Radmin VPN.

### 3. Transmita a sua tela

Abra o Peagate com o Radmin VPN ligado.

<img src="docs/passo-transmitir.png" width="820" alt="Tela Transmitir, com a escolha da tela, o botão de começar e o botão de copiar o link marcados">

1. Escolha a tela ou a janela que quer mostrar.
2. Clique em **Começar a transmitir**.
3. Copie o link e mande para os seus amigos.

Quem está assistindo aparece em **Assistindo agora**. Ali dá para tirar ou bloquear alguém.

Mande o link só para quem você confia: quando a imagem vai direto de um PC para o outro, vocês podem ver o IP de internet um do outro.

> O link muda toda vez que você abre o Peagate. Se fechar o programa, mande o link novo. Fechar também encerra a transmissão, então ele pergunta antes. Dá para desligar essa pergunta em **Configurações**.

### 4. Assista à tela de um amigo

#### Pelo link

Com o Radmin VPN ligado, abra o link no navegador.

<img src="docs/passo-entrar.png" width="620" alt="Página de quem assiste, com o campo de nome e o botão Entrar marcados">

1. Diga o seu nome.
2. Clique em **Entrar**.

#### Pelo Peagate, sem precisar de link

<img src="docs/passo-amigos.png" width="820" alt="Tela Amigos, com os botões Copiar, Adicionar e Assistir marcados">

1. Copie o seu IP e mande para o seu amigo.
2. Cole o IP dele e clique em **Adicionar**. Ele precisa fazer o mesmo com o seu, porque só funciona quando os dois se adicionam.
3. Quando ele começar a transmitir, você recebe um aviso e o botão **Assistir** aparece.

Atalhos na tela de quem assiste: `F` tela cheia, `M` silenciar, `P` janela flutuante.

## Atualizações

O Peagate avisa quando sai uma versão nova, e você decide se quer atualizar. Seus amigos e configurações continuam salvos.

Para procurar na hora, clique na versão, no canto de baixo do programa.

## Instalar uma versão anterior

1. Feche o Peagate.
2. Abra a [lista de versões](https://github.com/phbr13/peagate/releases) e encontre a que você quer.
3. Em **Assets**, baixe o `Peagate-Setup.exe` dela.
4. Abra o instalador. Ele troca a versão que você tem.

O Peagate vai continuar oferecendo a versão mais nova. Para ficar na anterior, clique em **Agora não**.

## Problemas comuns

**O Peagate fica pedindo para conectar o Radmin VPN**<br>
Abra o Radmin VPN e confira se ele está ligado. O Peagate continua sozinho.

**O link não abre para o meu amigo**<br>
Confira se ele está com o Radmin VPN ligado e na mesma rede que você, e se o link é o mais recente. Vocês precisam estar em uma **Rede privada**, porque a "Rede de jogos" tem um firewall próprio, que pode bloquear o Peagate.

**Aparece que o meu amigo não respondeu**<br>
O Peagate dele pode ter fechado, ou o Radmin VPN de um de vocês está desligado. Confira os dois e clique em **Tentar de novo**.

**Meu amigo aparece como "Falta essa pessoa adicionar você também"**<br>
Ele precisa adicionar o seu IP no Peagate dele e estar com o programa aberto.

**A transmissão está travando**<br>
Em **Qualidade**, escolha **Internet lenta**. Se forem só engasgos rápidos, **Filmes e vídeos** ajuda: a imagem chega 1 segundo depois, para travar menos. Cada pessoa que assiste usa mais um pouco da sua internet. Se o celular ou o PC de alguém não acompanhar, o Peagate deixa a imagem mais leve só para essa pessoa.

**Meu amigo não vê a imagem**<br>
Em **Configurações**, ative o **modo desenvolvedor** e troque o **Formato do vídeo**.

**Quem está na chamada ouve a própria voz**<br>
Em **Configurações**, deixe desligado **Compartilhar o áudio do Discord**.

Não resolveu? [Conte o que aconteceu](https://github.com/phbr13/peagate/issues).

## Desinstalar

No Windows, abra **Configurações > Aplicativos**, procure o Peagate e clique em **Desinstalar**.

## Como funciona por dentro

O Peagate é feito em [Electron](https://www.electronjs.org/), com JavaScript puro na interface e dois pequenos programas em C++, um para a imagem e um para o áudio.

```mermaid
flowchart LR
  subgraph A[PC de quem transmite]
    T[videocap.exe<br>imagem da tela] --> P[Peagate]
    S[audiocap.exe<br>som do PC] --> P
  end
  subgraph B[PC de quem assiste]
    N[Navegador ou Peagate]
  end
  P -- transmissão por WebRTC --> N
  P <-- página e sinalização<br>HTTP e WebSocket --> N
```

- **Transmissão.** Vai de um PC para o outro por WebRTC, sem servidor do Peagate no meio. Primeiro tenta ir direto, dentro de casa ou pela internet; se não conseguir em 3 segundos, vai pela rede do Radmin VPN. Se o caminho direto cair no meio, o app testa ele de novo e só volta se estiver melhor que o Radmin. Cada pessoa que assiste tem a própria conexão, então o envio cresce com o público. O formato pode ser H.264, H.265, VP9, AV1 ou VP8. Ao começar, o Peagate mede a internet com rajadas curtas para chegar logo na qualidade escolhida.
- **Imagem.** O `videocap.exe` captura o monitor ou a janela com o Windows Graphics Capture e entrega cada quadro pela placa de vídeo. Se ele não funcionar no seu PC, o Peagate usa a captura do Chrome, que pode entregar menos quadros.
- **Áudio.** O `audiocap.exe` usa a captura por processo do Windows (WASAPI) para pegar o som do PC sem o Discord e sem o próprio Peagate.
- **Página de quem assiste.** O Peagate abre um servidor local na porta 8080, ou na próxima livre. Ele entrega a página e combina a conexão. O link leva um código que muda a cada abertura.
- **Amigos no ar.** Enquanto está aberto, o Peagate manda um aviso por UDP, na porta 45899, só para os IPs da sua lista de amigos.
- **Segurança.** A janela do programa só aceita pedidos do próprio PC. A regra criada no firewall vale apenas para a faixa do Radmin VPN (26.0.0.0/8).
- **Seu IP de internet.** No caminho direto, você e quem assiste podem ver o IP de internet um do outro. Para descobrir o próprio endereço, os dois PCs perguntam a servidores públicos da Cloudflare e do Google (STUN), que não recebem a imagem nem o som. Para não usar esse caminho, ative o **modo desenvolvedor** e escolha **Só o Radmin** em **Caminho até os amigos**.
- **Seus dados.** Amigos e configurações ficam só no seu computador.

| Pasta ou arquivo | O que tem |
|---|---|
| `main.js` | Abre a janela e liga as partes do programa |
| `src/` | Servidor, amigos, avisos na rede, captura de tela e de som, atualizações |
| `ui/` | A janela do app (`host.html`, `host.css`, `js/`) e a página de quem assiste (`viewer.html`) |
| `sounds/` | Os sons dos avisos |
| `preload.js` | Leva a imagem capturada até a janela do app |
| `videocap.cpp` | A captura da tela |
| `audiocap.cpp` | A captura do som do PC |
| `build/` | O instalador |

## Como contribuir

Ideias, avisos de erro e código são bem-vindos.

**Achou um erro ou tem uma ideia?** Abra uma [issue](https://github.com/phbr13/peagate/issues). Para erros, conte a sua versão do Peagate, o que você fez e o que apareceu na tela.

**Quer mexer no código?** Você precisa do [Node.js](https://nodejs.org/) e do Git, no Windows.

1. Faça um fork e baixe o projeto, trocando `SEU-USUARIO` pelo seu nome de usuário no GitHub:
   ```
   git clone https://github.com/SEU-USUARIO/peagate.git
   cd peagate
   npm install
   npm start
   ```
2. Crie uma branch, faça a mudança e teste transmitindo e assistindo.
3. Abra um pull request contando o que mudou e por quê. Se mexeu no visual, mande um print.

Para mudanças grandes, abra uma issue antes, para combinarmos o caminho.

<details>
<summary>Dicas para testar</summary>

Dá para abrir uma segunda cópia ao lado do Peagate instalado, sem misturar os dados. No PowerShell:

```powershell
$env:PEAGATE_PORT = "8090"
$env:PEAGATE_USERDATA = "$env:TEMP\peagate-teste"
$env:PEAGATE_NO_ANNOUNCE = "1"
npm start
```

- `PEAGATE_PORT`: a primeira porta a tentar.
- `PEAGATE_USERDATA`: outra pasta para amigos e configurações.
- `PEAGATE_NO_ANNOUNCE`: não avisa os seus amigos que você está no ar.

Antes de enviar uma mudança, confira o código e rode os testes, que levam cerca de um minuto:

```powershell
npm run lint
npm test
```

Os testes abrem o app várias vezes, sem som e fora da tela. O Radmin não precisa estar ligado, mas o PC precisa estar em uma rede.

Para gerar o instalador, use `npm run build`. Ele fica em `dist/`.

O `audiocap.exe` e o `videocap.exe` já vêm prontos. Se mudar o `audiocap.cpp` ou o `videocap.cpp`, recompile no MSYS2 (MinGW64):

```
g++ -O2 -s -static -o audiocap.exe audiocap.cpp -lole32 -luuid
g++ -O2 -s -static -o videocap.exe videocap.cpp -ld3d11 -ldxgi -lruntimeobject -lwinmm -luuid -lole32
```

</details>

## Licença

O Peagate usa a licença [MIT](LICENSE): você pode usar, mudar e distribuir o código, desde que mantenha o aviso de autoria. Ao contribuir, você concorda que a sua contribuição siga a mesma licença.
