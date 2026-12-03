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
- **Inventário** — abrir contagem, contar, revisar diferenças, aplicar (gera ajustes com motivo).
- **Relatórios** — itens, posição, reposição, kardex, fechamento, produção, validade, compras. Exporta CSV, Excel e PDF (fórmulas em células são neutralizadas).
- **Ajustes** — importar planilha, locais, acessos, ambiente de treino.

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
npx vitest run tests/estoque-base.test.ts tests/estoque-producao-compras.test.ts tests/estoque-api-permissoes.test.ts tests/estoque-telas.test.tsx
```

Cobrem: saco de 25 kg − 3 lotes de 2 kg = 19 kg; alerta ao passar de 13 para 12 com mínimo 12; recebimento parcial; falta de insumo deixa a ordem pendente; confirmações simultâneas; estorno; baixa diária sem duplicar; importação repetida; operador sem acesso a mínimos/custos/histórico.

## Publicação

O deploy roda `prisma migrate deploy` (migração `20261205010000_estoque_base`, aditiva — não altera dados do Delivery).
