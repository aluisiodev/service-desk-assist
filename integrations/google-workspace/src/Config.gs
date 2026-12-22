/**
 * Configuração lida das Propriedades do script (Configurações do projeto → Propriedades do script).
 * Fica fora do código para nenhum segredo ir para o git.
 *
 *   SERVICE_DESK_URL           endereço do app publicado, ex.: https://meu-app.onrender.com
 *   WORKSPACE_INTEGRATION_KEY  o mesmo valor da variável de ambiente do app
 *   EMAIL_ALIASES              opcional, só para demonstração: {"seu@gmail.com":"ana.souza@example.com"}
 *
 * O "_" no fim do nome é uma convenção do Apps Script: a função some do menu "Executar" do
 * editor. Sobram lá só as que uma pessoa deve rodar (veja Triggers.gs).
 */
function getConfig_() {
  const props = PropertiesService.getScriptProperties();
  const url = (props.getProperty('SERVICE_DESK_URL') || '').trim().replace(/\/+$/, '');
  const key = (props.getProperty('WORKSPACE_INTEGRATION_KEY') || '').trim();

  // Só HTTPS: a chave viaja no cabeçalho e não pode ir em texto aberto.
  if (!/^https:\/\/[^/]+/.test(url)) throw new Error('Defina SERVICE_DESK_URL (começando com https://).');
  if (key.length < 32) throw new Error('Defina WORKSPACE_INTEGRATION_KEY (mínimo de 32 caracteres).');

  return { url: url, key: key, emailAliases: parseEmailAliases(props.getProperty('EMAIL_ALIASES')) };
}
