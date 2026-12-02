# Plataforma administrativa — Delivery (plano por fases)

Base: o site de Gestão de Folgas continua intacto como um módulo. Depois do login,
a pessoa escolhe **Delivery** ou **Gestão de Folgas** (`/modulos`).

Regras técnicas que valem pra todas as fases: dinheiro em centavos (Int); foto privada
só servida por rota autenticada; regras validadas no servidor; toda mudança grava
AuditLog; nada financeiro é excluído (cancela/estorna/corrige com histórico).

## Fase 1 — Base (feita)
- Escolha de módulo no login; acesso ao Delivery por usuário (Sem acesso / Operacional / Responsável), conferido no banco a cada uso. Diretor/Admin sempre tem tudo.
- Motoboys: cadastro, edição, inativação (nunca exclui); mudar chave Pix marca "em conferência" até a Administração aprovar.
- Bairros e taxas internas: só a Administração altera; histórico de taxas; busca sem acento/abreviação que nunca escolhe sozinha.
- Expediente: abertura com valor do caixa + foto obrigatória (validada no servidor: tipo real da imagem, dono, uso único), motoboys do dia, motoboy que entra depois.
- Fotos guardadas no banco atrás de `lib/storage.ts` (trocável por Vercel Blob/S3 sem mexer nas telas).

## Fase 2 — Entregas iFood + leitura por IA  (precisa de chave da API Anthropic no Vercel)
Registro de rota com vários pedidos, foto obrigatória por comanda, leitura automática (número, cliente, bairro, taxa),
campos não lidos sinalizados, preenchimento manual sempre possível, duplicidade de pedido, entrega manual, pendências de revisão.

## Fase 3 — Ocorrências (feita) + taxas de bairro + análises
- **Reenvio de pedido errado** (iFood, site próprio ou manual): foto da comanda reimpressa OBRIGATÓRIA (mesmo digitando tudo), rota e motoboy do reenvio, cookies errados em texto livre (qtd, valor unitário, reenviado/devolvido/perdido, destino), tipo de erro, justificativa. A IA lê produtos e preços da foto; o que ela não leu é digitado. Valor dos cookies = só o que foi afetado × preço da comanda; só a taxa de reentrega (+ retorno) entra no pagamento do motoboy.
- Alertas: quantidade maior que na comanda, produto que não está na comanda, sem preço, desconto/combo, foto ruim, possível duplicidade, pedido original não localizado. Responsabilidade começa "em apuração".
- Retorno de motoboy (liga ao pedido errado sem somar duas vezes) e taxa extra (justificativa + comprovante; valor ≠ pedido vai pra conferência).
- Tabela de bairros: importador com prévia (lista da loja embutida); nada sobrescreve em silêncio; mesmo nome com taxas diferentes vira conflito.
- Bairro fora da tabela: a atendente informa o valor + foto; vira "taxa digitada na mão" a avaliar.
- **Análises** (Administração e Responsável): por motoboy no período (taxas, reentregas, retornos, extras, total), lista das taxas digitadas na mão com foto, aprovar valor / cadastrar bairro na tabela, e a diferença iFood × loja só como informação.
- Fica pra depois: Central de Pendências completa (Fase 6) e o relatório diário de ocorrências do fechamento (Fase 6).

## Fase 4 — Caixa e maquininhas (feita, exceto o que depende de outras fases)
- Entradas e saídas de dinheiro físico com comprovante, motivo e quem recebeu/origem obrigatórios (servidor valida).
- Erro de lançamento = estorno com justificativa; o original continua guardado e sai do saldo.
- Fechamento de caixa: saldo esperado = abertura + entradas − saídas; divergência (falta/sobra) exige justificativa e **não é apagada** por ela.
- Caixa fechado não aceita lançamento; só a Administração reabre (fechamento antigo fica no histórico).
- Abertura do dia seguinte compara com o último saldo contado e exige justificativa se diferir.
- Maquininhas: cadastro, entrega/devolução/transferência entre motoboys (trava no banco: nunca com dois ao mesmo tempo).
- Fica para depois: relatório diário da maquininha com leitura por IA (Fase 5, no fechamento do motoboy); entrada automática do dinheiro entregue pelo motoboy (Fase 5); troca de responsável do Delivery no meio do dia.

## Caixa: saída é troco (feito junto com a Fase 5)
- A saída normal do caixa é só **dar troco** ("Troco para entrega"). Qualquer outra saída é **exceção**: justificativa escrita com pelo menos 15 letras + comprovante, destaque "Saída excepcional" na lista e contagem no fechamento do dia.
- Pagamento e adiantamento de motoboy não são lançados à mão no caixa: vêm da tela Pagamentos (a saída do caixa é lançada sozinha).

## Simplificação do dia a dia (pedido da Diretora)
- **Pedido iFood rápido** (topo de Entregas): nome da cliente, foto, valor da entrega, motoboy, Enviar. A IA lê número/endereço/bairro/horário da foto; a rota do motoboy é criada/usada sozinha (fica guardado quem saiu com cada pedido); o bairro só aparece pra preencher se a IA não achou na tabela. Lembra o último motoboy usado. Entrega manual fica recolhida abaixo.
- **Motoboy**: cadastro rápido só com o nome (Pix, WhatsApp etc. depois, em "Editar"); também dá pra cadastrar direto no pedido.
- **Logins do Delivery** (aba "Logins", só Administração): cria usuário + senha só do Delivery (sem ficha de funcionário), um por pessoa ou genérico; senha aparece uma vez; nova senha, desativar, operacional/responsável. Quem tem só login do Delivery entra direto no Delivery.

## Relatórios em mensagem, PDF e Excel + gráficos (fase 6, parte 1)
- Botões **Mensagem / PDF / Excel** em: Relatório do motoboy, Análises (todos os motoboys + pedidos errados e prejuízo), Fechamento do dia e Pagamentos. A mensagem vem formatada pra WhatsApp (copiar ou abrir no WhatsApp); PDF e Excel baixam na hora (dinheiro como número no Excel).
- **Gráficos** de barras nas Análises (por motoboy, por dia, prejuízo por tipo de erro) e no Relatório do motoboy (por dia).
- Gestão de Folgas: mantida como está (nada apagado), escondida do login — só o Delivery aparece; a Administração ainda a acessa por um link discreto em "Trocar módulo". Será refeita depois.
- Fica pra depois: Central de Pendências única, galeria já feita (Conferir fotos), checklist completo do dia.

## Tudo manual + conferência das fotos + limpar teste
- **Leitura por IA religada em produção** (`LEITURA_IA_ATIVA=true`; sem a variável fica desligada e tudo é manual): a IA lê a foto e preenche o que ajuda, mas o que a equipe DIGITA é o que vale. Se o valor da entrega digitado diverge do lido na foto, o pedido fica marcado "valor informado diverge da foto: R$ X a mais/a menos" (aparece na conferência, no relatório do motoboy e nas fotos). Com a IA desligada, "digitado na mão" não gera pendência.
- **Fechamento do motoboy**: a pergunta do site próprio (consumer) é obrigatória — quantidade, valor e foto do relatório — ou marcar que não houve; soma com iFood, manuais e reenvios/retornos/extras (lançados à mão). Relatório do motoboy mostra "divergência no valor informado" (a mais/a menos) por dia e no período; Pagamentos tem link "Ver entregas e divergências desse período".
- **Conferir fotos** (só Administração; também no menu do Painel do Diretor): todas as fotos do período ao lado do que foi digitado, com filtros (pedem atenção, pedidos errados, cancelados, por tipo e motoboy). Alertas por regra: conferência pendente, valor da entrega bem diferente da taxa do bairro, bairro fora da tabela, mesma foto em vários lançamentos, saída que não é troco, divergência de caixa/fechamento, foto enviada sem lançamento, cancelados.
- **Apagar dia de teste / Reabrir dia** (Painel, só Administração): apaga de verdade o dia e tudo dele (exige digitar APAGAR; fica no histórico com as contagens) pra abrir o expediente de novo.

## Encerrar o dia, relatório do motoboy e acesso total
- **Encerrar e enviar o dia** (fim da tela Fechamento): exige o caixa fechado; se faltar motoboy fechar ou maquininha voltar, só encerra com confirmação + motivo e o dia fica "Enviado com pendências". Depois disso o dia não aceita lançamentos; o dia seguinte abre normalmente. Administração vê tudo em **Dias enviados** e pode reabrir (reabre o caixa também; histórico guardado).
- **Relatório do motoboy** (todos do Delivery): por período, tudo que foi lançado — rotas e entregas com foto da nota, reentregas, retornos, taxas extras, site próprio, extrato da maquininha, total e (só Administração/Responsável) pagamentos.
- **Admin**: atalho "Delivery" no menu do Painel do Diretor; Diretor tem acesso a tudo.
- Cadastros iniciais (login "Delivery" e motoboys) entram no deploy por variáveis da Vercel (`DELIVERY_LOGIN_HASH`, `DELIVERY_MOTOBOYS`), sem dados no repositório público.

## Permissões e pedido de correção
- Quem só registra (Operacional/Responsável) executa tudo do dia a dia, mas **não cancela, estorna nem inativa**: usa "Pedir correção" (escreve o motivo do erro) e a Administração aprova (o sistema executa o cancelamento/estorno, com o texto da pessoa como motivo) ou recusa com explicação. Aba **Solicitações** (contador pra Administração). Um pedido pendente por lançamento (trava no banco). Nada é apagado.
- Cancelar/estornar/inativar (pedido, caixa, reenvio, retorno, taxa extra, motoboy, maquininha) é **só da Administração** — a trava é no servidor, não só na tela.

## Fechamento: extrato da maquininha e análises
- No fechamento do motoboy: total passado no cartão (digitado do extrato) + foto do extrato; é informativo (não entra no pagamento) e aparece nos totais/Análises.
- Análises com atalhos (hoje, ontem, últimos 3 dias, semana, mês), total de todos os motoboys e filtro por motoboy.
- **Pedidos errados e prejuízo** (Análises): prejuízo = cookies afetados (preço da comanda) + taxa de reentrega + retorno + outras despesas; por tipo de erro, por setor, taxa paga a quem fez o reenvio, resumo do que o sistema percebeu e cada nota com foto. A taxa vai pro motoboy do REENVIO; o motoboy que levou o pedido errado fica só como registro.

## Fase 5 — Fechamento dos motoboys e pagamentos (feita, exceto o relatório da maquininha)
- **Fechamento individual** (tela Fechamento): o sistema soma iFood + entregas manuais + reentrega/retorno/taxas extras (nunca o valor dos cookies, e entrega marcada "já no site próprio" não conta de novo); a atendente digita o relatório do site próprio (quantidade + valor + **foto do relatório**); o motoboy informa quanto diz ter a receber; qualquer divergência exige justificativa e fica registrada (não é apagada). Um fechamento ativo por motoboy/dia (trava no banco); a Administração pode anular (fica guardado, com motivo).
- **Dinheiro entregue pelo motoboy** no fechamento entra no caixa sozinho (entrada "Dinheiro entregue por motoboy"), com foto do dinheiro.
- **Fechamento geral** (topo da mesma tela, só leitura): quem já fechou/quem falta, totais calculado × informado, caixa, saídas excepcionais e pendências de conferência.
- **Pagamentos** (Administração e Responsável): ciclos segunda–quinta, sexta–domingo, semana inteira ou personalizado; ganho do período (inclui o site próprio dos fechamentos) − pago − adiantado = saldo; pagamento parcial; comprovante obrigatório (Pix ou foto); nunca paga mais que o saldo; períodos que se cruzam são recusados; mesmo valor/período em poucos minutos pede confirmação; Pix só pra chave aprovada; adiantamento exige justificativa; em dinheiro a saída do caixa é lançada sozinha; estorno só da Administração (estorna também a saída do caixa). Aviso dos dias do motoboy sem fechamento no período.
- Análises passam a incluir o site próprio dos fechamentos.
- **Fica pra depois:** relatório diário da maquininha com leitura por IA.

## Ajustes da Administração (dezembro)
- **Ajuda de combustível:** R$ 20,00 por motoboy por dia trabalhado (valor fixo em `lib/delivery-regras.ts`). Entra no total do dia, fica congelada no fechamento (`fuelAidCents`) e aparece no relatório do motoboy, nas Análises, nos pagamentos e nos resumos.
- **Extrato da maquininha depois do fechamento:** só a Administração anexa/troca (foto pode vir da galeria), mesmo com o dia encerrado; botão no Fechamento e na tela "Dias enviados". A troca guarda o anterior no histórico.
- **Aprovar todas as entregas:** botão da Administração (Fechamento e Entregas) aprova de uma vez as pendentes do dia; fica registrado em lote.
- **Alterar o valor da entrega:** só a Administração; guarda valor antigo/novo e o motivo, marca como conferida e, se o motoboy já foi fechado, refaz o total dele (a diferença vira divergência).
- **Pedido da equipe para alterar a taxa:** "Pedir alterar valor" na entrega (valor que o motoboy diz + explicação). A Administração vê o valor lançado, o valor pedido e a foto da entrega em Solicitações; aprovar muda o valor, recusar exige motivo.
- **Resumo completo do dia** (mensagem, PDF, Excel; também de dias anteriores em "Dias enviados"): resumo geral, cada motoboy com cada entrega e valor, total no iFood e no site próprio, pedidos errados (prejuízo = cookies + reenvio por outro motoboy + retornos + outras despesas), quem errou, fotos, valores para analisar, reclamações com prints, saídas do caixa fora do troco, pedidos de correção e pendências.

## Fase 6 — Administração
Central de pendências, galeria de evidências, relatórios PDF/Excel, gráficos, checklist de expediente completo.

## Pendências com motoboys, relatório completo e Relatório do dia (dezembro)

- **Cobrar motoboys** (`/delivery/pendencias`): o que ficou na rua fica em aberto até ser resolvido. Tipos: dinheiro (valor), maquininha/extrato, comanda faltando, prestar conta. A equipe deixa em aberto à mão; ao **encerrar o dia** o sistema cria sozinho a pendência de maquininha que não voltou (`assignmentId`) e de motoboy que trabalhou e não foi fechado (não duplica; reabrir o dia remove as automáticas).
- Dinheiro devolvido entra no caixa **de hoje** como ENTRADA "Dinheiro entregue por motoboy" (foto obrigatória), em partes se preciso (`CashMovement.pendencyId`); estornar o recebimento reabre a dívida. Maquininha devolvida e fechamento do motoboy resolvem sozinhos; comanda/prestar conta resolvem com um clique. **Baixa** (descontar/perdoar) é só da Administração, com motivo. Tudo no histórico de auditoria.
- Aviso: faixa no Painel e na tela de abrir expediente, item no checklist, contador no menu e seção no Resumo do dia. Botão "Copiar mensagem de cobrança" por motoboy.
- **Ajuda de combustível retroativa**: a migration `20261204010000` acrescenta os R$ 20 aos fechamentos antigos que tiveram movimento (soma no calculado e no informado, a divergência fica igual, nota no fechamento). As Análises/Pagamentos passam a contar a ajuda também de dia trabalhado ainda sem fechamento (igual ao relatório do motoboy).
- **Relatório do motoboy / Análise**: seção "Resumo das ocorrências" (explica se houve erro, quanto a loja perdeu, quem errou, cookies errados e a foto da comanda reenviada).
- **Relatório do dia** (`/delivery/relatorio-dia`, só Administração): escolhe a data; caixa (abertura e fechamento, valores e fotos), pedidos errados com prejuízo/quem errou/fotos, reclamações, e no fim quanto cada motoboy fez (com ajuda de combustível) e o total a pagar. Mesma base da mensagem/PDF/Excel (`/api/delivery/exportar?relatorio=dia&data=…`, `formato=json` para a tela).
- **Leitura da foto do relatório do site**: ao montar o Relatório do dia (tela/mensagem/PDF/Excel), o sistema lê uma vez a foto do relatório do site de cada motoboy fechado (`lib/relatorio-site-ia.ts`, resultado guardado em `Evidence.aiRead`) e compara com o que foi digitado: CONFERE / DIFERENTE / não lida / sem foto. Por motoboy o relatório mostra iFood, site digitado e o que a foto mostra, mais as fotos do relatório do site; as fotos das comandas "a analisar" saíram (a tabela fica).
- **Valor do site divergente da foto**: ao fechar o motoboy, o sistema lê a foto em segundo plano; se o valor digitado for diferente, o fechamento mostra "⚠ Valor divergente da foto" com o valor correto segundo a foto. A equipe usa "Pedir correção do valor" (escreve o valor correto e o motivo → pedido `CORRIGIR_SITE` em Solicitações, com a foto anexada). A Administração aprova (refaz o total calculado e a divergência do fechamento; o valor antigo fica no histórico) ou recusa. O Relatório do dia também mostra o valor correto segundo a foto.
