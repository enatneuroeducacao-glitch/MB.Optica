# Instalador nativo do MB Gestão para Windows — SQLite offline

## Objetivo

Distribuir o MB Gestão como aplicativo Windows independente. O computador da óptica não precisa ter Docker Desktop, Node.js ou PostgreSQL instalados. O banco principal é SQLite local; a sincronização em nuvem é opcional e não é necessária para abrir ou operar o sistema.

## Conteúdo empacotado

- `node.exe`: runtime Node.js 22 incluído no instalador.
- `app/`: aplicação Next.js standalone, assets estáticos, Prisma Client e schema/migrações SQLite.
- `prisma-cli/`: Prisma CLI isolado para executar migrações no banco local.
- Recursos nativos incluídos no instalador Tauri/NSIS.

Não há contêiner Docker nem servidor PostgreSQL no perfil SQLite nativo.

## Banco e configuração local

- Banco principal: `mb-gestao.db`, dentro da pasta de dados do aplicativo no AppData do usuário do Windows.
- Configuração local: arquivo `.env` na mesma pasta, com segredos gerados na primeira inicialização.
- Backups: subpasta `backups`, fora da pasta de instalação.
- Atualizar ou reinstalar o aplicativo não deve apagar o banco nem a configuração local.

Cada instalação usa seu próprio diretório de dados. Não copie um banco de outra instalação por cima do banco existente sem backup, conferência de integridade e procedimento de migração/adaptação.

## Primeiro acesso

1. O Tauri prepara o diretório de dados, cria a configuração local e inicializa o SQLite.
2. O Prisma aplica as migrações versionadas.
3. Quando ainda não existe administrador, o aplicativo nativo fornece o token de bootstrap à tela `/setup` por um comando local do Tauri.
4. O administrador informa nome, e-mail e senha. A senha deve ter pelo menos 8 caracteres e conter letras, números e caractere especial.
5. O bootstrap só pode ser concluído uma vez. Depois da criação do primeiro usuário, o comando nativo deixa de fornecer o token.

A recuperação automática do token está disponível no instalador SQLite nativo. Em implantação web fora do Tauri, o token continua sendo fornecido pelo ambiente de implantação.

## Proteção de bancos existentes

O aplicativo não deve marcar automaticamente uma baseline em um banco preexistente que contenha tabelas da aplicação, mas não tenha histórico `_prisma_migrations`.

Nessa situação, a inicialização é interrompida sem alterar os dados. A adoção explícita:

1. verifica a integridade SQLite;
2. cria um backup consistente e valida esse backup;
3. compara o schema existente com a baseline preservada;
4. cancela sem marcar migrações se houver divergência;
5. somente quando o schema corresponde exatamente, registra a baseline e aplica migrações posteriores.

Não executar adoção ou migração em banco de produção sem backup verificado.

## Backup e restauração

- O backup usa a API de backup do SQLite, adequada para banco em uso.
- Cada cópia é validada com `PRAGMA integrity_check`.
- A restauração interrompe o servidor local, cria primeiro uma cópia pré-restauração e valida o arquivo escolhido.
- Se a restauração falhar, o aplicativo tenta repor a cópia anterior e reiniciar o servidor.
- O usuário deve confirmar que o sistema voltou a responder antes de considerar a restauração concluída.

## Inicialização e operação

1. O Tauri localiza os recursos nativos empacotados.
2. Prepara a pasta de dados no AppData.
3. Executa `prisma migrate deploy` usando o SQLite local.
4. Inicia o servidor Next.js com Node.js empacotado, vinculado a `127.0.0.1:3000`.
5. Aguarda `/api/health/ready`, que verifica também a conexão com o banco.
6. Exibe a janela do MB Gestão após a confirmação de prontidão.

O processo do servidor local é encerrado quando o aplicativo termina. Não é necessário criar serviço Windows.

## Atualizações e limitações

- O atualizador automático baseado no fluxo Docker/PostgreSQL não se aplica ao perfil SQLite nativo.
- Atualizações do instalador devem ser tratadas como implantação controlada, com backup, verificação da versão e preservação do AppData.
- Assinatura digital do instalador, teste de upgrade de bancos reais, teste de restauração em ambiente isolado e homologação de execução em cada computador de destino continuam sendo critérios de liberação.
- A compilação bem-sucedida do instalador não substitui o teste de inicialização, primeiro acesso, operações, backup e restauração no Windows de destino.

**Regra de liberação:** não substituir a instalação em uso nem atualizar o computador da loja enquanto a homologação do executável e a validação do banco local não estiverem concluídas.
