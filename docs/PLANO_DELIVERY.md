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

## Fase 3 — Ocorrências
Pedido errado (produtos afetados × preço da comanda), reentrega, retorno, taxa extra, relatório de ocorrências.

## Fase 4 — Caixa e maquininhas (feita, exceto o que depende de outras fases)
- Entradas e saídas de dinheiro físico com comprovante, motivo e quem recebeu/origem obrigatórios (servidor valida).
- Erro de lançamento = estorno com justificativa; o original continua guardado e sai do saldo.
- Fechamento de caixa: saldo esperado = abertura + entradas − saídas; divergência (falta/sobra) exige justificativa e **não é apagada** por ela.
- Caixa fechado não aceita lançamento; só a Administração reabre (fechamento antigo fica no histórico).
- Abertura do dia seguinte compara com o último saldo contado e exige justificativa se diferir.
- Maquininhas: cadastro, entrega/devolução/transferência entre motoboys (trava no banco: nunca com dois ao mesmo tempo).
- Fica para depois: relatório diário da maquininha com leitura por IA (Fase 5, no fechamento do motoboy); entrada automática do dinheiro entregue pelo motoboy (Fase 5); troca de responsável do Delivery no meio do dia.

## Fase 5 — Fechamento dos motoboys e pagamentos
Fechamento individual (site próprio + iFood + adicionais, sem duplicidade), geral, ciclos seg–qui / sex–dom / personalizado,
pagamentos parciais, adiantamentos, anti-duplicidade.

## Fase 6 — Administração
Central de pendências, galeria de evidências, relatórios PDF/Excel, gráficos, checklist de expediente completo.
