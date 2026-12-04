# Manual do Estoque — La Mia Dolce Vita

O Estoque fica no mesmo site, em **/estoque** (card "Estoque" na tela de módulos).

## Quem acessa (níveis)

| Nível | Pode |
|---|---|
| **Operador** | Buscar itens, dar entrada/saída/baixa do dia, transferir, contar estoque. **Não** muda mínimos, custos nem histórico. |
| **Produção** | Tudo do Operador + planejar, aprovar e concluir produções. |
| **Gestor** | Tudo acima + receitas, fornecedores, compras, estorno, importação de planilha, aprovar contagem, reabrir baixa. |
| **Administrador** | Tudo + criar logins do Estoque (Ajustes → "Quem acessa o Estoque") e o ambiente de treino. |

As regras são conferidas no servidor a cada ação (esconder botão na tela não é a única proteção).

## Telas

- **Início** — alertas de estoque baixo, vencimentos e atalhos.
- **Itens** — busca por nome, código ou código de barras (leitor USB digita no campo de busca; no celular use a câmera). Cada item pode ter vários códigos e fotos.
- **Movimentar** — Entrada, Saída, Baixa do dia, Transferência. Toda movimentação guarda motivo, hora e usuário.
- **Produção** — receitas com versões; planejar → aprovar (reserva os insumos) → concluir (consome insumos e gera o produto, com lote). Se faltar insumo, a ordem fica **pendente por falta**, sem reservar nada. Estorno desfaz a produção (não é possível se o produto já foi usado).
- **Compras** — fornecedores, sugestão de compra (consumo médio × prazo de entrega + margem de segurança), pedidos com recebimento parcial.
- **Transferências** e **Cotações** — ver abaixo.
- **Inventário** — abrir contagem (geral, parcial ou rotativa; comum ou cega), contar, pedir recontagem, revisar diferenças, aplicar (gera ajustes com motivo).
- **Relatórios** — itens, posição, reposição, kardex, fechamento, produção, validade, compras. Exporta CSV, Excel e PDF (fórmulas em células são neutralizadas).
- **Ajustes** — importar planilha, locais, acessos, ambiente de treino.

## Novidades da versão 2 (reformulação)

**Nota fiscal** (`/estoque/notas`): envie o XML (lido sem IA, com lote e validade quando a nota traz), o PDF/foto (leitura por IA, *só se ligada*) ou digite à mão. O sistema avisa nota **duplicada** (mesma chave, mesmo fornecedor+número+série+data+valor, ou mesmo arquivo). Você confere item por item: liga ao item do estoque (o sistema **aprende** o vínculo por EAN, código do fornecedor ou nome, e nunca cria item sozinho), informa o recebido, lotes e validade, e escreve o motivo de qualquer diferença. Só dá entrada quando tudo estiver conferido — tudo ou nada, e nunca duplica. Dá pra salvar o rascunho e voltar. Só o Gestor vê/altera preços.

**Baixa diária por setor** (`/estoque/baixa-diaria`): cada setor (local marcado como “setor” em Ajustes) fecha o dia. “Sem consumo hoje” é um fechamento de verdade (sem baixa fictícia). Rascunho salvo sozinho (continua em outro aparelho). Reabrir (Gestor) estorna e, ao fechar de novo, fica **Corrigida**. Horário-limite e dias exigidos em Ajustes → Regras.

**Perdas** (`/estoque/perdas`): motivo, lote, foto e observação. Acima do limite (padrão R$ 100, configurável) o operador deixa **pendente** e o saldo só baixa quando o Gestor aprova. Degustação e consumo interno são saídas próprias.

**Correções** (`/estoque/movimentacoes` → “Pedir correção”; aprovação em `/estoque/correcoes`): o operador não apaga nada; pede. Aprovado, o lançamento errado é estornado (fica no histórico) e o certo é lançado.

**Lotes e validade**: validade efetiva = a menor entre a do fabricante e “abertura + validade depois de aberto”. “Abrir embalagem” cria um sublote sem mexer nas fechadas. FEFO usa a validade efetiva. Etiquetas com QR e código de barras (`/estoque/etiquetas`).

**Situação do estoque**: Sem estoque › Crítico › Baixo › Excessivo › Normal; “Mínimo não definido” é pendência de cadastro (o sistema não inventa parâmetro). Itens antigos sem lote/validade continuam valendo, só ficam sinalizados.

**Notificações** (sino): estoque, validade (30/15/7/3/1/0 dias, configurável), baixa pendente, notas, correções, perdas, inventário, preço subiu. Calculadas na hora; ler marca como lida.

**Painel da Administração** (`/estoque/painel`): indicadores com filtro por período, setor, categoria e fornecedor; cada cartão abre a lista que o explica. **Extrato** do item com saldo anterior/posterior.

**Inventário (P2)**: três tipos — *Geral* (todos os itens ou uma categoria), *Parcial* (só os itens que você escolher) e *Rotativa* (os N itens que estão há mais tempo sem serem contados; quem nunca foi contado vem primeiro — dá pra rodar o estoque aos poucos, por dia). **Contagem cega**: quem conta não vê o saldo do sistema; o servidor nem envia esse número ao operador (só o Gestor vê). Na cega, o operador não consegue “chutar até bater”: contar de novo só quando o Gestor pedir a **recontagem**. A primeira contagem fica guardada, e a **acurácia** (quantos itens a primeira contagem acertou) aparece na lista de contagens e no relatório. Só o Gestor aprova ajustes; item com recontagem pendente não pode ser ajustado.

**Relatórios novos (P2/P3)**: *Curva ABC* (valor consumido; só Gestor/Admin), *Giro de estoque*, *Cobertura* (quantos dias o disponível dura no ritmo dos últimos 30 dias), *Acurácia do inventário*, *Capital parado* (valor por categoria e itens sem saída há 60+ dias; só Gestor/Admin) e *Perdas* por motivo e por item. O consumo considera venda, uso, baixa diária, degustação, consumo interno e produção; perdas e vencimentos não entram (são outro relatório). Itens sem custo cadastrado ficam fora das contas em dinheiro e são contados à parte.

**Transferências entre locais (P3)** (`/estoque/transferencias`): o operador *pede*; o Gestor *aprova e envia* (pode reduzir a quantidade; a saída da origem segue o FEFO) ou recusa com motivo; quem está no destino *confere e recebe*. Enquanto está “a caminho” a quantidade não está em nenhum local. O que chegou entra no destino **nos mesmos lotes**; o que **não chegou volta para a origem** e a transferência fica marcada com diferença (explicação obrigatória), com aviso para o Gestor. Cancelar só antes do envio. Não dá pra receber mais do que foi enviado. Cada passo fica no histórico do item e na auditoria.

**Cotação comparativa (P3)** (`/estoque/cotacoes`, só Gestor/Admin): você abre uma cotação (com os itens abaixo do mínimo ou escolhendo), **digita o preço que cada fornecedor passou** (telefone, WhatsApp, site — o sistema *não* consulta preço sozinho), compara item a item (o mais barato fica marcado; você pode escolher outro), vê o total, a economia em relação ao último preço pago e quanto custaria comprar tudo de um fornecedor só. “Gerar pedidos” cria **um pedido de compra por fornecedor, como rascunho**, com os preços da cotação; depois segue o fluxo normal de Compras. Só gera se todo item tem preço.

**Previsão de ruptura e compra (P3)** (relatório): com o consumo dos últimos 30 dias, mostra quando cada item acaba, quanto comprar para cobrir N dias (já descontando o disponível e o que está a caminho), a variação do consumo contra os 30 dias anteriores e avisos (“acaba antes do pedido chegar”, “sem pedido a caminho”, “pedido atrasado”). É uma **estimativa**: não conhece sazonalidade, encomendas nem promoções.

**Logins e senha temporária**: em **Ajustes → Quem acessa o Estoque** a Administração cria o login (usuário, senha temporária e nível). A senha criada ou gerada por ali é **temporária**: no primeiro acesso a pessoa é levada a **/trocar-senha** e o Estoque fica **bloqueado no servidor** até ela trocar (mínimo 8 caracteres, diferente da atual, sem senhas óbvias como 12345678). Depois pode trocar quando quiser em *perfil → Trocar minha senha*. A senha da Direção não é trocada por essa tela. Nova senha gerada pela Administração volta a ser temporária.

**Permissões**: exportar CSV/Excel/PDF só Gestor+; operador não vê custo; configurações só Administração; aprovar perdas/correções só Gestor+.

## Limitações e dependências (honesto)

- Leitura de **foto/PDF por IA** só funciona com `LEITURA_IA_ATIVA=true` e `ANTHROPIC_API_KEY` na Vercel. Sem isso, a nota abre para digitação manual (o arquivo fica guardado). O **XML** não depende de IA.
- Arquivos de nota: até 4 MB (limite da Vercel) e ficam no banco.
- Unidades de nota que não convertem (CX, SC, PC…) não são comparadas automaticamente com o recebido; o operador digita o recebido na unidade do item.
- Cotação: os preços são digitados por você; não há integração com sites ou WhatsApp de fornecedores. Previsões são projeções simples da média recente (sem sazonalidade, sem modelo estatístico). Transferência em trânsito não aparece no saldo de nenhum local até ser recebida. Dupla verificação (2FA) e backups dependem de configuração externa (conta/Neon), não do código.
- As telas foram verificadas por build e testes automáticos; **não** foram inspecionadas visualmente em navegador (sem login local de teste).

## Plano de reversão

As migrações `20261208000000_estoque_v2`, `20261208000001_estoque_inventario_cego` e `20261208000002_estoque_contagem_acuracia` `20261208000003_estoque_transferencias_cotacoes` (só tabelas novas) e `20261208000004_usuario_trocar_senha` (uma coluna) são **aditivas** (só cria colunas/tabelas, nada é apagado nem alterado). Para voltar atrás: reverter o commit no GitHub (a Vercel publica a versão anterior; as colunas novas ficam sem uso e não atrapalham). Dados de notas, perdas e fechamentos ficam preservados.

## Regras importantes

- O saldo **nunca** é digitado: é a soma das movimentações. Nada fica negativo.
- Saída usa **FEFO** (vence primeiro, sai primeiro). Lote vencido, em quarentena ou descartado não conta como saldo utilizável.
- Unidades: kg, g, L, mL, un. Converte só dentro da mesma família (peso↔peso, volume↔volume); peso↔volume é bloqueado.
- Cada ação tem chave de idempotência: apertar duas vezes não duplica.
- Estorno cria um lançamento contrário; o original é preservado.

## Migração do MarketUP — passo a passo

1. Em **Ajustes → Importar planilha**, baixe os modelos (`/estoque/modelo-produtos.csv`, `/estoque/modelo-fornecedores.csv`).
2. Cole seus produtos no modelo (CSV ou XLSX).
3. Envie e veja a **prévia**: linhas novas, duplicadas e com erro (há relatório de erros).
4. Confirme. Importar o mesmo arquivo de novo **não duplica**.
5. Faça uma **contagem de inventário** para lançar os saldos iniciais.
6. Defina mínimos e fornecedores principais dos itens críticos.

## Ambiente de treino

Em **Ajustes → Ambiente de treino** o Administrador carrega dados fictícios (itens e fornecedores com prefixo `demo-`) para a equipe treinar, e remove depois.

## Como rodar os testes de aceitação

```bash
npx vitest run tests/estoque-base.test.ts tests/estoque-producao-compras.test.ts tests/estoque-api-permissoes.test.ts tests/estoque-telas.test.tsx tests/estoque-v2.test.ts tests/estoque-v2-api.test.ts
```

Cobrem: saco de 25 kg − 3 lotes de 2 kg = 19 kg; alerta ao passar de 13 para 12 com mínimo 12; recebimento parcial; falta de insumo deixa a ordem pendente; confirmações simultâneas; estorno; baixa diária sem duplicar; importação repetida; operador sem acesso a mínimos/custos/histórico.

## Publicação

O deploy roda `prisma migrate deploy` (migração `20261205010000_estoque_base`, aditiva — não altera dados do Delivery).
