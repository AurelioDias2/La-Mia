import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { dinheiroOpcional, lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { reenvioSchema } from "@/lib/delivery-validations";
import { registrarReenvio, type ProdutoReenvio } from "@/lib/delivery-ocorrencias";
import { dataDoExpediente } from "@/lib/delivery-date";

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, reenvioSchema);
  if (resposta) return resposta;

  const comanda = dinheiroOpcional(data.comandaDeliveryFee, "Valor da entrega da comanda");
  const reentrega = dinheiroOpcional(data.reentregaFee, "Taxa de reentrega");
  const retorno = dinheiroOpcional(data.returnFee, "Taxa de retorno");
  const outra = dinheiroOpcional(data.otherExpense, "Outra despesa");
  for (const x of [comanda, reentrega, retorno, outra]) if (!x.ok) return x.resposta;

  const produtos: ProdutoReenvio[] = [];
  for (const pr of data.products) {
    const preco = dinheiroOpcional(pr.unitPrice, `Valor unitário de "${pr.name}"`);
    if (!preco.ok) return preco.resposta;
    produtos.push({ name: pr.name, qtyAffected: pr.qtyAffected, qtyResent: pr.qtyResent, qtyReturned: pr.qtyReturned, qtyLost: pr.qtyLost, unitPriceCents: preco.v, destination: pr.destination || null });
  }

  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });

  try {
    const inc = await prisma.$transaction((tx) =>
      registrarReenvio(tx, {
        userId: session!.user.id, shiftId: shift.id, origin: data.origin, originalOrderNumber: data.originalOrderNumber, customerName: data.customerName,
        motoboyId: data.motoboyId, originalMotoboyId: data.originalMotoboyId || null, routeId: data.routeId, errorType: data.errorType, description: data.description, sector: data.sector,
        involvedName: data.involvedName, evidenceId: data.evidenceId,
        comandaDeliveryFeeCents: (comanda as any).v, reentregaFeeCents: (reentrega as any).v, returnFeeCents: (retorno as any).v,
        returnMotoboyId: data.returnMotoboyId, otherExpenseCents: (outra as any).v, otherExpenseNote: data.otherExpenseNote, products: produtos,
      })
    );
    return NextResponse.json(inc, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
