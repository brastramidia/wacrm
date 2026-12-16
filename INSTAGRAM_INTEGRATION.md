# Instagram Direct no WACRM

## Auditoria técnica e plano inicial

- Next.js App Router, React, Supabase SSR e Realtime. O painel lê tabelas com RLS. Rotas privadas usam requireRole e o serviço de backend precisa delimitar cada acesso por account_id. Dono e administrador configuram integrações, vendedor responde, visualizador consulta.
- As migrations 017, 022, 036, 037, 040, 059 e 066 já isolam contas, aceitam telefone vazio, tornam a conversa única por contato, deduplicam mensagens por conversa e mantêm os horários do painel. Preservar esses contratos. Identificar o contato por conta do CRM, conta profissional e remetente do Instagram. Não inferir vínculos por nome ou telefone.
- A Inbox hidrata contatos e mensagens em tempo real. Atribuição, notas, histórico e negócios usam os mesmos IDs. Hoje o compositor, mídia, reações e modelos usam endpoints específicos do WhatsApp. Adotar um caminho de texto próprio para Direct e indicar anexos recebidos.
- O webhook do WhatsApp coordena Flows, automações e IA. O motor tem filtros, espera persistida e cron. Manter Flows e templates específicos do WhatsApp. Conferir o canal e a última entrada verificada no servidor inclusive ao retomar uma espera.
- Há um agente configurável por conta em ai_configs, contexto recente, busca de conhecimento, limite e transferência humana. Reusar o agente e adicionar seleção de canais. Preservar WhatsApp como padrão dos cadastros existentes.
- As configurações atuais têm painel de WhatsApp com diagnóstico e desconexão. Agrupar os dois canais na mesma seção mantendo o link antigo. Seguir tipografia, cores, foco e espaçamento atuais, com filtros compactos e identificação acessível nos cartões.

## Etapas e validação

1. Migration incremental, isolamento de credenciais e ingestão transacional. Validar deduplicação, histórico, RLS e isolamento em PostgreSQL local.
2. Instagram Login oficial, estado de uso único, troca e renovação de token criptografado, inscrição e desconexão. Validar assinatura e erros sem credenciais reais.
3. Webhook de mensagens, resposta pelo servidor e política conservadora de 24 horas. Integrar à Inbox, contatos, oportunidades e configurações.
4. Roteamento de IA, gatilhos por canal, condições e esperas. Testar limites e regressões.
5. Rodar testes, lint, typecheck e build. Documentar preparação da Meta e homologação. A aplicação remota da migration e a publicação dependem de autorização do responsável.


## Escopo entregue

A integração usa Instagram API with Instagram Login. Cada conta do CRM conecta um perfil profissional. A assinatura de mensagens inicia a coleta de novos directs. A caixa de entrada reúne os canais com filtros, pesquisa, ícones, atribuição, histórico e resposta de texto. O canal vem do contato, e a oportunidade registra a origem mesmo se o contato for removido do negócio. Os contatos de Instagram ficam fora dos disparos de WhatsApp.

As mensagens de texto entram pelo webhook. Anexos sem texto aparecem como aviso. Esta versão não importa conversas anteriores à conexão, não sincroniza mensagens enviadas pelo aplicativo nativo, edições ou exclusões e não transfere arquivos pelo Direct. Os modelos, reações, botões e Flows existentes são recursos de WhatsApp.

O recebimento e a confirmação do banco são síncronos. Um erro de persistência retorna 503 para permitir reentrega. O banco deduplica por conversa e identificador da mensagem. A busca do perfil, as automações e a IA rodam em `after()` após a gravação. A interrupção do processo nessa fase pode exigir atendimento manual. Uma retransmissão já gravada não dispara o bot de novo. O envio repete apenas a gravação local em caso de falha após aceite. Em caso de resposta incerta da rede, confira a conversa no Instagram antes de repetir o envio.

## Preparação em ambiente de teste

1. Separe um domínio HTTPS estável para homologação. A sessão do CRM, o início do login e o callback precisam usar a mesma origem. A Meta precisa alcançar o webhook sem senha de preview ou página intermediária. Use um projeto Supabase de teste separado.
2. Com autorização do responsável, aplique as migrations anteriores até 070 e depois [a migration do Instagram](supabase/migrations/20261216212010_instagram_direct.sql). Num projeto atualizado até 070, aplique apenas o novo arquivo. Faça isso antes de ativar esta versão do CRM, pois consultas de IA e automações usam as novas colunas. Não execute um push indiscriminado contra produção.
3. Preserve a configuração existente do Supabase, inclusive a chave de serviço no servidor e o chaveiro de criptografia. A rotina `npm run secrets:reencrypt` inclui o token do Instagram após a migration. A licença MIT original está em [LICENSE](LICENSE).
4. Verifique o perfil da loja. Deve ser profissional, do tipo empresa ou criador. No aplicativo Instagram, em controles de mensagens, habilite o acesso às mensagens por ferramentas conectadas, se essa opção estiver disponível. O caminho escolhido usa login do Instagram e dispensa a vinculação a uma Página do Facebook. [Plataforma oficial](https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/) · [Coleção de referência da Meta](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api)
5. Abra [Meta for Developers](https://developers.facebook.com/apps/). Crie ou selecione um app empresarial compatível com Instagram. No painel, adicione o caso de uso de gerenciamento de mensagens do Instagram ou o produto Instagram. Selecione **API setup with Instagram login**. Os rótulos variam conforme o painel.
6. Na área de configuração do Instagram, identifique o **Instagram App ID** e o **Instagram App Secret**. Use os campos da integração Instagram para OAuth. Mantenha as credenciais WhatsApp nos campos existentes. Se o painel pedir que vincule uma conta de teste, adicione o perfil profissional e aceite o convite pelo Instagram. Enquanto o app estiver em desenvolvimento, use participantes com as funções e acessos de teste exigidos pelo painel.
7. Em **Business Login for Instagram** ou nas configurações de login, cadastre a URI de redirecionamento HTTPS exata, incluindo o caminho e sem barra final. Exemplo com domínio fictício `https://crm.exemplo.com/api/instagram/callback`. Configure o domínio do app, a política de privacidade, o contato e as instruções de exclusão de dados exigidos pelo painel. O callback OAuth serve somente para o retorno do login.
8. Em **Permissions and Features**, habilite `instagram_business_basic` para a identidade e `instagram_business_manage_messages` para mensagens. O botão **Conectar** solicita esses dois escopos. Para atender contas de terceiros, confira o nível de acesso exigido, prepare o processo de App Review e conclua a verificação empresarial solicitada pela Meta. [Permissões oficiais](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api?entity=request-23987686-ab559ffb-8e2c-4b0a-b43a-5737b6d2f672)

### Variáveis do servidor

Preencha no ambiente de teste ou em `.env.local`. Na Vercel use as variáveis do ambiente correspondente. Os valores de exemplo são instruções de preenchimento. Nenhuma variável nova recebe o prefixo NEXT_PUBLIC.

| Variável | Valor |
| --- | --- |
| INSTAGRAM_APP_ID | Instagram App ID do painel |
| INSTAGRAM_APP_SECRET | Segredo do Instagram Login |
| INSTAGRAM_GRAPH_VERSION | Versão ativa escolhida no painel, no formato vNN.N |
| INSTAGRAM_REDIRECT_URI | https://crm.exemplo.com/api/instagram/callback, com seu domínio |
| INSTAGRAM_VERIFY_TOKEN | Valor aleatório exclusivo gerado pela equipe e repetido no cadastro do webhook |
| INSTAGRAM_WEBHOOK_SECRET | Opcional. Segredo do aplicativo que assina as entregas caso seja diferente do Instagram App Secret |
| CRON_SECRET | Segredo aleatório da Vercel para autenticar a renovação diária |
| AUTOMATION_CRON_SECRET | Segredo já usado pelo agendador de automações do WACRM |

Gere cada segredo aleatório separadamente, por exemplo com `openssl rand -hex 32`. Mantenha os arquivos locais de segredos fora do Git. Configure a infraestrutura para ocultar parâmetros de consulta dos callbacks e cabeçalhos de autorização nos logs. Reinicie o servidor de homologação depois de configurar as variáveis.

### Webhook, conexão e aprovação

1. Em **Instagram → Webhooks**, selecione o objeto **Instagram**. Informe a URL pública `https://crm.exemplo.com/api/instagram/webhook` com o domínio da homologação. Cole o mesmo valor de `INSTAGRAM_VERIFY_TOKEN` no campo de verificação. Use **Verificar e salvar**. O endpoint devolve o desafio somente quando o token confere.
2. Assine o campo **messages**. A entrega POST exige assinatura HMAC-SHA256 válida. Um desafio GET aceito comprova apenas a verificação da URL. Para testar a assinatura e o roteamento, envie uma mensagem real por um perfil de teste autorizado ao perfil da loja.
3. Entre como administrador ou proprietário no CRM e abra **Configurações → Integrações → Instagram Direct → Conectar**. Faça login com o perfil profissional, confira o perfil e conceda as duas permissões. O servidor valida o estado OAuth de uso único, vinculado à sessão, usuário e conta por dez minutos. Ele troca o código por um token, obtém o token de longa duração, consulta o perfil e inscreve a conta em `messages` por `/{professional_id}/subscribed_apps`. O token fica criptografado com AES-256-GCM.
4. Confira o @usuário no painel. **Testar conexão** consulta o perfil e reafirma a inscrição da conta na Meta. **Desconectar** apaga o vínculo e o token locais, cancela estados OAuth pendentes e tenta retirar a inscrição remota. Para revogar a autorização também na Meta, remova o aplicativo nas configurações do Instagram. O histórico permanece no CRM.
5. Para testar o atendimento, envie um direct de outro perfil. Em **Caixa de entrada → Instagram**, responda com texto, recarregue e confira o histórico. Atribua a conversa a um vendedor e confira o recebimento no perfil de teste. Em **Contatos**, confirme o usuário ou identificador. Em **Pipelines**, crie um negócio com esse contato e verifique o ícone de origem.
6. Para a análise da Meta, prepare uma gravação mostrando o login, a concessão das permissões, o recebimento de uma mensagem, a resposta, a consulta do perfil e a desconexão. Inclua as instruções de acesso ao ambiente de revisão e explique como cada permissão é usada. Ative o modo público somente quando os requisitos de acesso forem atendidos e a publicação autorizada. [Envio oficial de mensagens](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api?entity=request-23987686-59e5000b-326c-42a1-8545-b984c7fd0e40)

## Operação e janelas

- A renovação usa a expiração informada pela API. Nos últimos sete dias de validade o servidor tenta renovar ao usar a conexão e pela tarefa diária de `vercel.json`, em `GET /api/instagram/refresh` às 05h15 UTC com `Authorization: Bearer <CRON_SECRET>`. Em outra hospedagem agende essa chamada diariamente. Uma conexão expirada exige nova autorização.
- Em **Agentes de IA → Configuração**, selecione os canais, defina a base de conhecimento e o atendente de transferência. Teste primeiro um rascunho. Para atendimento automático, ative o assistente e as respostas automáticas e use uma conversa sem responsável. A IA compartilha a base e usa o histórico de texto da conversa selecionada. Um pedido de atendimento humano pode pausar o bot, registrar o resumo e atribuir ao responsável escolhido.
- Em **Automações**, abra o cartão do gatilho e selecione mensagem recebida, palavra-chave, primeiro contato ou primeira mensagem. Escolha Instagram, WhatsApp ou ambos. Para ramificar, adicione uma condição **Canal de origem**. Use envio de texto e, se necessário, uma espera seguida de outro envio. As automações anteriores permanecem no WhatsApp. Um gatilho ativo de mensagem ou palavra-chave tem prioridade sobre a IA no canal escolhido.
- Configure o agendador já existente de esperas para chamar `GET /api/automations/cron` com o cabeçalho `x-cron-secret` igual a `AUTOMATION_CRON_SECRET` a cada minuto ou no intervalo adequado ao plano. A tarefa diária de renovação atende outra finalidade. Um agendador externo com cabeçalhos personalizados atende essa rota.
- O servidor consulta a última mensagem de cliente antes de cada envio de Direct, inclusive no retorno de uma espera. Usa a janela conservadora de 24 horas para vendedores, IA e automações, inclusive quando houver uma possível extensão. O limite local de texto é 1.000 bytes UTF-8. O WhatsApp preserva os modelos aprovados e as mensagens livres dos motores também exigem janela aberta. [Política de mensagens](https://developers.facebook.com/docs/messenger-platform/send-messages/%23limits/) · [Atualizações da Meta](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog/)

## Diagnóstico e validação local

- Botão desabilitado ou erro de banco. Confira a origem HTTPS, variáveis do servidor e a migration, inclusive as permissões de serviço. O painel de integração do Instagram exige administrador ou proprietário.
- Falha de autorização. Confira a URI idêntica nos dois lados, funções de teste e permissões. Reinicie a conexão no mesmo navegador se a sessão expirou.
- Webhook 403. Confira o token no GET e o segredo de assinatura no POST. Ausência de mensagens exige conferir a assinatura do campo, o perfil autorizado e a permissão de acesso às mensagens. O CRM descarta ecos e entregas destinadas a perfis sem conexão.
- Falha de envio. Confira o horário da última mensagem recebida, as permissões, a conta profissional vinculada e o diagnóstico da integração. Acompanhe os registros de execução de automações no CRM.
- Para verificar o projeto use `npm test`, `npm run lint`, `npm run typecheck` e `npm run build`. Os testes de transporte usam respostas controladas. A verificação local do banco usou PostgreSQL temporário via PGlite, pgvector e estruturas de autenticação e armazenamento de teste. Cobriu as migrations em ordem, leitura entre contas, privilégios de credenciais e RPC, duplicação de eventos, separação de identidades, origem da oportunidade, persistência após desconexão e bloqueio de recebimento após desvincular. A validação do Instagram real e do Supabase hospedado exige homologação autorizada.


### Resultado desta revisão local

- 2.040 testes passaram em 184 arquivos. TypeScript e build passaram. O lint terminou com 0 erros e 39 avisos.
- O build local respondeu ao desafio de teste com HTTP 200, rejeitou um POST sem assinatura com 403 e recusou acessos anônimos à configuração, envio e renovação com 401.
- A conexão real, o painel com sessão autenticada, a entrega de mensagens pelo Instagram e os agendadores hospedados seguem pendentes de homologação. Nenhum banco remoto recebeu a migration e não houve publicação.

