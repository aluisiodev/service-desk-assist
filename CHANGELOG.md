# Changelog

## Não publicado

- O projeto mudou de nome: de "Nexo Assist" para "Service-desk assist".
- Os pacotes passaram para o escopo `@sda/*` e os e-mails de exemplo para `@example.com` (domínio reservado para exemplos, RFC 2606).
- O cookie de sessão mudou de nome: quem estava conectado precisa entrar de novo.
- Bancos existentes precisam ser recriados com `npm run db:reset` (veja "Publicar" no README).
- Next.js 16.5.3 e hono 4.13.28, por avisos de segurança.
- Marca nova: um balão de conversa com um "certo".
- Chamados pelo Google Forms, com Google Apps Script (`integrations/google-workspace`): rotas `/api/integrations/workspace/tickets` e `/report`, ligadas pela variável `WORKSPACE_INTEGRATION_KEY`.
- Correção: pedidos simultâneos com a mesma `Idempotency-Key` criavam mais de um chamado.
