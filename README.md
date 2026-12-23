<div align="center">

<img src="logo.png" width="110" alt="">

# Peagate

**Mostre a sua tela para os seus amigos, com o som do PC, direto do seu computador para o deles.**

[**Baixar para Windows**](https://github.com/phbr13/peagate/releases/latest/download/Peagate-Setup.exe) · [Passo a passo](#passo-a-passo) · [Problemas comuns](#problemas-comuns)

<img src="docs/transmitir.png" width="820" alt="Peagate transmitindo uma tela, com dois amigos assistindo">

</div>

## O que é

O Peagate é um programa gratuito para transmitir a tela para amigos: um jogo, um filme, uma aula ou o que você quiser mostrar.

- **Imagem de qualidade.** Até 60 quadros por segundo e 20 Mbps, na resolução da sua tela.
- **Som do PC, sem eco.** O áudio do Discord fica de fora, então dá para assistir em chamada sem ninguém ouvir a própria voz de volta.
- **Sem conta e sem site no meio.** O vídeo vai do seu PC para o dos seus amigos.
- **Você escolhe quem entra.** Qualquer um com o link ou só os amigos que você marcar.
- **Quem assiste não precisa instalar o Peagate.** O link abre no navegador.

## O que você precisa

- Um PC com Windows 10 ou 11, de 64 bits.
- O [Radmin VPN](https://www.radmin-vpn.com/), que é gratuito. **Quem transmite e quem assiste precisam dele.**

O Radmin VPN coloca o seu PC e os dos seus amigos em uma mesma rede particular, como se estivessem na mesma casa. É por ela que o Peagate envia a sua tela.

## Passo a passo

### 1. Prepare o Radmin VPN

Todos instalam o Radmin VPN. Depois, uma pessoa cria a rede e as outras entram nela. Só é preciso fazer isso uma vez.

**Todos:**

1. Baixe o programa no [site do Radmin VPN](https://www.radmin-vpn.com/) e instale.
2. Abra e confira se ele está ligado. Se não estiver, clique no botão de ligar.

**Quem vai criar a rede:**

1. No menu **Rede**, clique em **Criar rede**.
2. Escolha **Rede privada**. A opção "Rede de jogos" tem um firewall próprio, que pode bloquear o Peagate.
3. Invente um nome e uma senha e confirme.
4. Mande o nome e a senha para os seus amigos.

**Quem vai entrar:**

1. No menu **Rede**, clique em **Conectar à rede**.
2. Escolha **Rede privada** e digite o nome e a senha que você recebeu.

Pronto: os amigos aparecem na lista do Radmin VPN. Os nomes dos botões podem mudar um pouco conforme a versão.

### 2. Instale o Peagate

1. Baixe o [instalador do Peagate](https://github.com/phbr13/peagate/releases/latest/download/Peagate-Setup.exe) e abra.
2. Se o Windows mostrar um aviso azul dizendo que protegeu o seu PC, clique em **Mais informações** e em **Executar assim mesmo**. Ele aparece porque o instalador não tem assinatura digital, que é paga.
3. Escolha se quer um atalho na área de trabalho e clique em **Instalar**.
4. Quando o Windows pedir permissão, aceite. Ela libera o Peagate no firewall, só para a rede do Radmin VPN.

### 3. Transmita a sua tela

1. Abra o Peagate com o Radmin VPN ligado.
2. Em **Tela ou janela**, escolha o que quer mostrar.
3. Clique em **Começar a transmitir**.
4. Em **Convidar**, copie o link e mande para os seus amigos.

Quem está assistindo aparece em **Assistindo agora**. Ali dá para tirar ou bloquear alguém.

> O link muda toda vez que você abre o Peagate. Se fechar o programa, mande o link novo.

### 4. Assista à tela de um amigo

**Pelo link:** com o Radmin VPN ligado, abra o link no navegador, diga o seu nome e clique em **Entrar**.

**Pelo Peagate, sem precisar de link:**

1. Em **Amigos**, copie o **Seu IP** e mande para o seu amigo.
2. Peça o IP dele, cole em **Adicionar amigo** e clique em **Adicionar**.
3. O seu amigo faz o mesmo com o seu IP. Só funciona quando os dois se adicionam.

Quando um amigo começar a transmitir, você recebe um aviso e é só clicar em **Assistir**.

<div align="center">
<img src="docs/amigos.png" width="820" alt="Lista de amigos do Peagate, com um deles transmitindo">
</div>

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
Confira se ele está com o Radmin VPN ligado e na mesma rede que você, e se o link é o mais recente. Se vocês usam uma "Rede de jogos", crie uma "Rede privada".

**Meu amigo aparece como "Falta essa pessoa adicionar você também"**<br>
Ele precisa adicionar o seu IP no Peagate dele e estar com o programa aberto.

**A transmissão está travando**<br>
Em **Qualidade**, escolha **Equilibrada** ou **Leve**. Cada pessoa que assiste usa mais um pouco da sua internet.

**Meu amigo não vê a imagem**<br>
Em **Configurações**, troque o **Formato do vídeo**.

**Quem está na chamada ouve a própria voz**<br>
Em **Configurações**, deixe desligado **Compartilhar o áudio do Discord**.

Não resolveu? [Conte o que aconteceu](https://github.com/phbr13/peagate/issues).

## Desinstalar

No Windows, abra **Configurações > Aplicativos**, procure o Peagate e clique em **Desinstalar**.

---

Quer mexer no código? Veja [DESENVOLVIMENTO.md](DESENVOLVIMENTO.md).
