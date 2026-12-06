import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { cancelarEncomenda, confirmarEncomenda, mudarProducao, pedirAutorizacao, registrarContato, registrarRetirada } from "@/lib/enc-pedidos";
import { estornarPagamento, registrarPagamentoManual } from "@/lib/enc-pagamentos";
import { acaoSchema } from "@/lib/enc-validations";

// Ações do dia a dia sobre uma encomenda. Cada uma é uma transação (cliques repetidos não duplicam nada).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, acaoSchema);
  if (l.resposta) return l.resposta;
  const a = l.data;
  const id = params.id;
  try {
    switch (a.acao) {
      case "confirmar": return NextResponse.json(await prisma.$transaction((tx) => confirmarEncomenda(tx, { id, userId: g.userId, conferiuDisponibilidade: a.conferiuDisponibilidade })));
      case "cancelar": await prisma.$transaction((tx) => cancelarEncomenda(tx, { id, userId: g.userId, nivel: g.level, motivo: a.motivo })); break;
      case "producao": await prisma.$transaction((tx) => mudarProducao(tx, { id, userId: g.userId, status: a.status })); break;
      case "retirada": await prisma.$transaction((tx) => registrarRetirada(tx, { id, userId: g.userId, quemRetirou: a.quemRetirou, palavraChave: a.palavraChave, forcar: g.especial })); break;
      case "autorizacao": await prisma.$transaction((tx) => pedirAutorizacao(tx, { orderId: id, userId: g.userId, rule: a.rule, justification: a.justification, valueCents: a.valueCents })); break;
      case "contato": await prisma.$transaction((tx) => registrarContato(tx, { orderId: id, userId: g.userId, template: a.template, result: a.result, note: a.note })); break;
      case "pagamento": return NextResponse.json(await prisma.$transaction((tx) => registrarPagamentoManual(tx, { orderId: id, userId: g.userId, method: a.method, amountCents: a.amountCents, note: a.note })));
      case "estorno": {
        if (g.level !== "ADMIN") return NextResponse.json({ error: "SO_ADMINISTRACAO", message: "Só a Administração autoriza estornos." }, { status: 403 });
        await prisma.$transaction((tx) => estornarPagamento(tx, { paymentId: a.paymentId, adminId: g.userId, amountCents: a.amountCents, motivo: a.motivo, attachmentId: a.attachmentId }));
        break;
      }
    }
    return NextResponse.json({ ok: true });
  } catch (e) { return tratarErroEnc(e); }
}
