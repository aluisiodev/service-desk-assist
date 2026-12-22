# Integração com o Google Workspace

Um funcionário responde o Google Forms **"Abrir chamado de TI"**. Um script do Google (Apps Script) manda a resposta para o Service-desk assist, que decide a prioridade por regra e abre o chamado. O script anota o resultado na planilha e envia um e-mail de confirmação.

```
Google Forms ──▶ planilha "Chamados" ──▶ onFormSubmit (Apps Script)
                        ▲                       │  POST /api/integrations/workspace/tickets
                        │                       │  x-integration-key · Idempotency-Key
                        │                       ▼
   número, prioridade, motivo e prazo ◀── Service-desk assist
                                                │
                                                └──▶ e-mail de confirmação (número, prazo e artigo sugerido)
```

## Arquivos

| Arquivo | O que faz |
|---|---|
| `src/Mapping.gs` | Funções puras: resposta do Forms → corpo da API, resposta da API → planilha e e-mail. É a parte testada |
| `src/Api.gs` | Chamada HTTP com até 3 tentativas e a mesma `Idempotency-Key` |
| `src/Sheet.gs` | Leitura e escrita na planilha; aba **Log** com HTTP e latência de cada execução |
| `src/Mail.gs` | E-mail de confirmação |
| `src/Triggers.gs` | Gatilho do Forms e instalação do gatilho por código |
| `src/Config.gs` | Lê as Propriedades do script |
| `setup/CreateForm.gs` | Roda uma vez, num projeto separado: cria o formulário e a planilha |
| `appsscript.json` | Manifesto: fuso horário e permissões |

## Permissões (escopos) e por quê

| Escopo | Para quê |
|---|---|
| `spreadsheets.currentonly` | Ler e escrever **só nesta planilha**, não nas outras da conta |
| `script.external_request` | Chamar a API do app |
| `script.send_mail` | Enviar o e-mail de confirmação. O script usa `MailApp`, que só envia; `GmailApp` pediria acesso à caixa de entrada |
| `script.scriptapp` | Criar o gatilho por código (`installTriggers`) |

## Instalação

Antes de começar, o app precisa estar publicado com esta versão, com o banco do service desk recriado (veja "Publicar" no README da raiz) e com a variável `WORKSPACE_INTEGRATION_KEY` definida. Para gerar a chave:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### 1. Criar o formulário e a planilha

1. Abra <https://script.google.com>, crie um projeto novo e apague o código que vier nele.
2. Cole o conteúdo de `setup/CreateForm.gs`, salve, escolha `createSupportForm` e clique em **Executar**.
3. Autorize. Como o script é seu e não foi verificado pelo Google, pode aparecer um aviso: **Avançado → Acessar**.
4. O registro de execução mostra três links: editar o formulário, responder e a planilha.
5. No formulário, em **Configurações → Respostas → Coletar endereços de e-mail**, escolha **Verificado**.
6. Pode apagar esse projeto do Apps Script: ele tinha permissões amplas e não é mais necessário.

### 2. Enviar o script para a planilha

1. Abra a planilha **Chamados** → **Extensões → Apps Script**. Isso cria o script ligado à planilha.
2. Em **Configurações do projeto**, copie o **ID do script**.
3. Ative a API do Apps Script em <https://script.google.com/home/usersettings>.
4. No terminal, nesta pasta (`integrations/google-workspace`):

```powershell
Copy-Item .clasp.json.example .clasp.json   # cole o ID do script dentro dele
npx @google/clasp login
npx @google/clasp show-file-status          # deve listar appsscript.json e os 6 arquivos de src/
npx @google/clasp push
```

O `push` substitui o que estiver no editor pelo que está nesta pasta. O `.clasp.json` fica fora do git.

### 3. Configurar e ligar

1. No editor, **Configurações do projeto → Propriedades do script**, adicione:

| Propriedade | Valor |
|---|---|
| `SERVICE_DESK_URL` | Endereço do app publicado, com `https://` |
| `WORKSPACE_INTEGRATION_KEY` | O mesmo valor da variável do app |
| `EMAIL_ALIASES` | Só para demonstração: `{"seu@gmail.com":"ana.souza@example.com"}` |

2. Recarregue o editor, escolha `installTriggers` e clique em **Executar**.

`EMAIL_ALIASES` existe porque os funcionários de exemplo usam `@example.com`, um domínio que não recebe e-mail. Com o apelido, o chamado é aberto como Ana Souza e a confirmação chega na sua caixa. Numa empresa de verdade, essa propriedade fica vazia.

### 4. Testar

1. Responda o formulário. Em alguns segundos a linha ganha número, prioridade, motivo e prazo, e o e-mail chega.
2. No editor, execute `reprocessLastResponse`. A mesma resposta é enviada de novo: o número continua o mesmo, nenhum chamado novo aparece e nenhum outro e-mail sai. É a `Idempotency-Key` funcionando.

## O que significa cada status

| Status da integração | Significado |
|---|---|
| Aberto | Chamado criado e confirmação enviada |
| Possível duplicata | A pessoa já tem um chamado aberto quase igual; a coluna **Chamado** mostra qual |
| Recusado | Dados inválidos ou e-mail que não é de um funcionário. Repetir não resolve |
| Pendente | O app não respondeu ou a configuração está errada. Pode ser reenviado sem risco de duplicar |

## Decisões

- **Prioridade por regra, sem IA.** O formulário já entrega os fatos em campos fechados (quem é afetado, se impede o trabalho, se há alternativa). Uma regra fixa dá sempre a mesma resposta, não custa nada e é fácil de testar.
- **A chave de idempotência vem da resposta.** O gatilho da planilha não informa o id da resposta do Forms. O script calcula um hash de planilha + data e hora do envio + e-mail: a mesma resposta gera sempre a mesma chave. Ela fica gravada na coluna **ID da resposta**.
- **Marca "Pendente" antes de chamar o app.** Se a execução cair no meio, a linha não se perde.
- **Colunas achadas pelo nome, não pela posição.** Dá para reordenar a planilha sem quebrar o script. Não renomeie as perguntas do Forms: elas são o contrato com o `Mapping.gs`.

## Limitações

- **E-mail verificado:** com **Verificado**, o Google confirma quem respondeu. Com "Entrada do participante", qualquer um pode digitar o e-mail de outra pessoa e abrir um chamado em nome dela.
- **Conta gratuita:** o Google limita e-mails e chamadas por dia ([cotas](https://developers.google.com/apps-script/guides/services/quotas)).
- **App no plano gratuito:** se ele estiver parado, a primeira chamada pode demorar ou falhar. As 3 tentativas cobrem parte dos casos; o resto fica "Pendente".
- **Os testes não usam o Google.** `test/` roda a lógica no Node com imitações da planilha, do e-mail e da API. O funcionamento no Google de verdade é conferido pelo passo 4.
