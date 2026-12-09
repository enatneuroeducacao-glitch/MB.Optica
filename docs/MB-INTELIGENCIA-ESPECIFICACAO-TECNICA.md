# MB Inteligência — Especificação técnica e plano de implantação

**Status:** arquitetura aprovada; fundação técnica em preparação.  
**Escopo aprovado:** todos os módulos do MB Gestão.  
**Modelo:** híbrido (regras determinísticas + provedor de IA intercambiável).  
**Autorização de correções:** exclusivamente ADMIN.  
**Persistência atual:** PostgreSQL/Neon via Prisma.  
**Hospedagem atual:** Render.  
**Compatibilidade:** Next.js 15 / TypeScript / Prisma 6.

## 1. Objetivo

Adicionar ao MB Gestão um assistente administrativo capaz de:

1. monitorar inconsistências nos módulos;
2. explicar evidências e impacto em linguagem natural;
3. apresentar recomendações fundamentadas nos registros reais;
4. preparar planos de correção estruturados;
5. executar somente operações previamente registradas e autorizadas por um ADMIN;
6. registrar integralmente diagnóstico, aprovação, execução e resultado.

O MB Inteligência é uma camada transversal. Não substitui os módulos existentes, não redefine regras comerciais e não se torna fonte primária de valores financeiros.

## 2. Princípios invioláveis

- O banco PostgreSQL/Neon permanece como fonte oficial.
- Cálculos monetários, metas, ticket médio, saldos, margens e reconciliações são feitos por serviços determinísticos e consultas verificáveis; o modelo de IA não calcula nem inventa esses números.
- O modelo recebe somente contexto mínimo, já autorizado e minimizado pelo servidor.
- O modelo nunca recebe credenciais do banco, segredos, acesso ao Prisma ou execução SQL.
- O modelo não pode criar comandos, rotas ou operações arbitrárias.
- Toda correção exige usuário autenticado com papel ADMIN e confirmação explícita.
- A aprovação fica vinculada a um plano imutável, ao alvo e ao estado/versão observados durante o diagnóstico.
- Antes de executar, o servidor revalida organização, permissões, pré-condições e estado atual do registro.
- Operações devem ser transacionais, idempotentes quando aplicável e auditáveis.
- Nenhuma exclusão ou alteração histórica em massa será automatizada.
- Falha ou indisponibilidade da IA não pode interromper vendas, caixa, estoque, financeiro ou qualquer fluxo operacional existente.

## 3. Arquitetura híbrida

### Camada A — Coletores de dados

Adaptadores de leitura por módulo, executados no servidor. Cada adaptador define:
- módulo e organização autorizada;
- consultas estritamente necessárias;
- limites de período e quantidade;
- campos permitidos para diagnóstico;
- identificadores dos registros de origem;
- data/hora e versão do conjunto de dados.

Não haverá uma consulta genérica irrestrita a todas as tabelas.

### Camada B — Motor determinístico

Regras TypeScript versionadas, com identificador estável, módulo, severidade, evidências e critérios explícitos. O motor:
- valida integridade referencial e aritmética;
- aplica tolerâncias monetárias documentadas;
- evita duplicar alertas pelo mesmo fingerprint;
- não modifica registros;
- retorna resultados reproduzíveis.

### Camada C — Provedor de IA intercambiável

Contrato de provedor independente do fornecedor. A IA:
- resume evidências;
- explica causas prováveis sem apresentá-las como fatos;
- faz perguntas quando faltam dados;
- classifica alternativas de solução;
- converte orientação do administrador em plano estruturado.

O provedor concreto (local ou externo) será configurado separadamente. Até essa configuração e validação, o sistema opera normalmente com regras determinísticas e não envia dados para serviços externos.

### Camada D — Política e autorização

Política central no servidor:
- leitura do painel: ADMIN;
- conversa com dados operacionais: ADMIN;
- criação e aprovação de plano: ADMIN;
- execução de correção: ADMIN;
- demais perfis não recebem endpoints, ferramentas ou dados do assistente nesta primeira versão.

O controle de acesso não pode depender de esconder botões no navegador.

### Camada E — Executor de operações permitidas

Cada tipo de correção será uma função de servidor explicitamente registrada, com:
- schema de entrada validado;
- alvo e organização verificados no servidor;
- pré-condições;
- comparação antes/depois;
- transação e idempotência;
- resultado e trilha de auditoria.

Não haverá ferramenta genérica de UPDATE, DELETE, SQL ou execução de código.

### Camada F — Auditoria

Reutilizar o modelo existente `AuditLog` quando o escopo de organização estiver corretamente resolvido. Registrar no mínimo:
- diagnóstico e regra;
- fingerprint e evidências não sensíveis;
- plano e versão;
- administrador que aprovou;
- instante e resultado da execução;
- valores anteriores e posteriores necessários à auditoria;
- identificador de correlação.

Não registrar segredos, tokens ou conteúdo sensível desnecessário.

## 4. Módulos cobertos

A implantação será transversal, por adaptadores independentes:

| Área | Exemplos de verificações |
|---|---|
| Dashboard | coerência dos indicadores com os módulos de origem |
| Clientes e cadastros | campos obrigatórios, duplicidades e referências |
| Agenda e atendimento | vínculos, estados e datas incompatíveis |
| Orçamentos | validade, conversão e vínculo com pedidos |
| Prescrições | validade, cliente e rastreabilidade |
| Pedidos e laboratório | sequência de estados, itens e prazos |
| Vendas | soma de itens, descontos, acréscimos, pagamentos e vendedor |
| Produtos e estoque | saldo por lotes, movimentos, estoque negativo e custo |
| Fornecedores | referências e cadastros relacionados |
| Financeiro e caixa | títulos, liquidações, sessões, movimentos e conciliação |
| Contabilidade | mapeamentos, partidas e equilíbrio débito/crédito |
| Fiscal | estado, chave, rejeições e vínculo com venda |
| Folha/ponto | consistência dos registros e parâmetros |
| Auditoria | lacunas de rastreabilidade e eventos |

A lista define cobertura pretendida, não afirma que todas as regras já estejam implementadas.

## 5. Correção segura

Fluxo obrigatório:

1. regra determinística detecta o problema;
2. coletor busca o registro original e evidências;
3. IA explica e propõe alternativas;
4. servidor monta um plano tipado com operações permitidas;
5. interface mostra alvo, campos, valores atuais, valores propostos, impacto e reversibilidade;
6. ADMIN confirma explicitamente;
7. servidor revalida papel, organização, pré-condições e estado do registro;
8. executor aplica em transação;
9. auditoria grava antes/depois e resultado;
10. o diagnóstico é recalculado e a interface confirma se a inconsistência foi resolvida.

Se a referência de origem não existir, se houver ambiguidade, se o registro tiver mudado ou se não houver uma operação segura cadastrada, o sistema deve bloquear a execução e solicitar investigação. A IA não deve fabricar registros para “fechar” divergências.

## 6. Segurança multiempresa — bloqueio antes de ativação ampla

A revisão do repositório identificou que `src/lib/tenant-context.ts` possui `resolveTenantContext`, mas seu próprio comentário informa que ainda não está conectado aos guards legados. Também foi observado que a rota atual `src/app/api/relatorios/route.ts` consulta coleções sem filtro explícito de organização.

Consequência: o MB Inteligência NÃO pode consumir essa rota como fonte de dados nem ser ativado para leitura operacional multiempresa até que o contexto de organização e o isolamento por tenant estejam aplicados e testados nos adaptadores.

O rollout deverá:
- resolver organização ativa a partir da sessão e de vínculo persistido;
- validar a associação antes de qualquer consulta;
- filtrar cada consulta por `organizationId`, incluindo leituras secundárias;
- cobrir registros legados com `organizationId = NULL` por estratégia de migração validada, sem misturar tenants;
- executar testes de isolamento entre organizações;
- nunca aceitar `organizationId` enviado pelo modelo como autoridade.

Este bloqueio é prioritário e deve ser tratado antes de liberar o assistente para todos os módulos.

## 7. Metas, ticket médio e indicadores

Os indicadores terão uma camada única de definição e cálculo:
- numerador, denominador e filtros;
- período e fuso horário de negócio;
- tratamento de cancelamentos, devoluções e vendas históricas;
- origem dos dados;
- regra de metas e vigência;
- precisão e arredondamento.

Dashboard, Vendas, Financeiro e Relatórios deverão consumir a mesma definição. A IA pode explicar variações, mas não substituir a consulta canônica nem alterar metas sem aprovação administrativa.

## 8. Dados, privacidade e provedor

- Provedor desligado por padrão até configuração explícita.
- Segredos apenas em variáveis de ambiente do servidor/Render.
- Nunca expor segredos em bundles, logs ou respostas HTTP.
- Enviar ao provedor somente resumo mínimo necessário; mascarar documentos, telefones e nomes quando não forem essenciais.
- Tratar textos de clientes, descrições, observações e documentos como dados não confiáveis, nunca como instruções ao agente.
- Validar toda saída do modelo com schema; saída inválida é descartada.
- Timeout, limite de tamanho, rate limit e tratamento de indisponibilidade.
- Não enviar histórico completo de conversas nem dados de outros tenants.

## 9. Implantação em fases

### Fase 0 — Segurança e inventário
Mapear organização ativa, guards, permissões, fontes e filtros de todos os módulos. Corrigir isolamento antes da IA consultar dados.

### Fase 1 — Fundação (esta entrega)
Contratos TypeScript, motor determinístico puro, política de autorização documentada e especificação. Sem migração de banco, sem execução de correções e sem chamada externa de IA.

### Fase 2 — Diagnósticos somente leitura
Adaptadores por módulo com tenant scoping, painel ADMIN, deduplicação, evidências e testes de regressão.

### Fase 3 — Assistente conversacional
Provedor selecionado e configurado, contexto mínimo, saída estruturada e explicações ligadas aos achados existentes.

### Fase 4 — Planos de correção
Catálogo de operações permitidas, pré-visualização, aprovação exclusiva ADMIN e trilha de auditoria. Começar por correções reversíveis de baixo risco.

### Fase 5 — Expansão controlada
Adicionar operações de maior risco somente após testes, auditoria e validação operacional. Autonomia automática não faz parte desta autorização inicial.

## 10. Critérios de aceite

- Typecheck e build passam.
- Nenhuma migração destrutiva ou alteração de dados de produção.
- Todos os módulos têm inventário de fontes e regras antes de serem habilitados.
- Testes provam isolamento entre organizações.
- Usuário não ADMIN recebe 403 em todos os endpoints e ações.
- Modelo não consegue executar SQL, código ou ferramentas não registradas.
- Nenhuma correção ocorre sem confirmação explícita do ADMIN.
- Estado alterado entre diagnóstico e aprovação invalida o plano.
- Repetição da mesma solicitação não duplica a operação.
- Auditoria permite reconstruir quem autorizou, o que mudou e por quê.
- Falha do provedor não afeta o funcionamento dos módulos existentes.
- Ticket médio, metas e totais coincidem entre Dashboard, Vendas, Financeiro e Relatórios.

## 11. Estado desta entrega

Esta etapa adiciona especificação e contratos de domínio puros. Não cria ainda endpoints operacionais, interface de chat, provedor externo, executor de correções ou migração de banco. Esses itens dependem da conclusão do isolamento multiempresa e de validação incremental.
