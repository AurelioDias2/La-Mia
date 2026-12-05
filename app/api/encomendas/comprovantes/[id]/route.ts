import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { candidatasDoComprovante, conferirPagamento, editarComprovante, vincularComprovante } from "@/lib/enc-pagamentos";

const schema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("vincular"), orderId: z.string() }),
  z.object({ acao: z.literal("buscar"), busca: z.string().max(80).nullish() }),
  z.object({
    acao: z.literal("editar"), amountCents: z.number().int().min(0).nullish(), payerName: z.string().max(120).nullish(), beneficiary: z.string().max(120).nullish(), bank: z.string().max(80).nullish(),
    pixKey: z.string().max(120).nullish(), transactionId: z.string().max(120).nullish(), scheduled: z.boolean().optional(), method: z.enum(["PIX", "CARTAO", "DINHEIRO"]).optional(), note: z.string().max(300).nullish(),
  }),
  z.object({ acao: z.literal("conferir"), decisao: z.enum(["ANALISADO", "AGUARDANDO_BANCO", "DIVERGENTE", "CONFIRMAR", "REJEITAR"]), valorCreditadoCents: z.number().int().min(1).nullish(), nota: z.string().max(500).nullish() }),
]);

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  const a = l.data;
  try {
    if (a.acao === "vincular") { await prisma.$transaction((tx) => vincularComprovante(tx, { paymentId: params.id, orderId: a.orderId, userId: g.userId })); return NextResponse.json({ ok: true }); }
    if (a.acao === "buscar") {
      const pay = await prisma.orderPayment.findUnique({ where: { id: params.id } });
      return NextResponse.json({ candidatas: await candidatasDoComprovante(prisma, { phone: pay?.senderPhone, payerName: pay?.payerName, amountCents: pay?.amountCents, busca: a.busca }) });
    }
    if (a.acao === "editar") {
      const { acao: _a, ...dados } = a; void _a;
      await prisma.$transaction((tx) => editarComprovante(tx, { paymentId: params.id, userId: g.userId, dados: { ...dados, amountCents: dados.amountCents ?? undefined } }));
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json(await prisma.$transaction((tx) => conferirPagamento(tx, { paymentId: params.id, userId: g.userId, nivel: g.level, decisao: a.decisao, valorCreditadoCents: a.valorCreditadoCents, nota: a.nota })));
  } catch (e) { return tratarErroEnc(e); }
}
