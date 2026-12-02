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

## Fase 4 — Caixa e maquininhas
Entradas/saídas com comprovante, fechamento de caixa com divergência, controle e relatório de maquininhas, troca de responsável.

## Fase 5 — Fechamento dos motoboys e pagamentos
Fechamento individual (site próprio + iFood + adicionais, sem duplicidade), geral, ciclos seg–qui / sex–dom / personalizado,
pagamentos parciais, adiantamentos, anti-duplicidade.

## Fase 6 — Administração
Central de pendências, galeria de evidências, relatórios PDF/Excel, gráficos, checklist de expediente completo.
