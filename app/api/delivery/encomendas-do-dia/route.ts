import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery, requireEncomendas } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { listarEncomendas, pendenciasEncomendas } from "@/lib/enc-agenda";
import { dataDoExpediente } from "@/lib/delivery-date";
import { isoDe, somarDias } from "@/lib/enc-tempo";
import { envioPendente } from "@/lib/enc-dia";
import { encomendasAtivo } from "@/lib/modulos";

// Aviso para o Delivery (abertura do caixa): o que está marcado para hoje e amanhã e o que está pendente nas Encomendas.
// Só leitura e dados mínimos; quem tem acesso às Encomendas recebe também os links.
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (!encomendasAtivo()) return NextResponse.json(null);
  const enc = await requireEncomendas();
  const hoje = dataDoExpediente();
  const h = isoDe(hoje), a = isoDe(somarDias(hoje, 1));
  const [dia, pend, listaPendente] = await Promise.all([listarEncomendas(prisma, { de: h, ate: a }), pendenciasEncomendas(prisma, hoje), envioPendente(prisma, hoje)]);
  const linha = (v: (typeof dia)[number]) => ({
    id: v.id, numero: v.number, cliente: v.customerName ?? "Cliente sem nome", hora: v.pickupMin, data: v.pickupDate,
    resumo: v.items.map((i) => `${i.quantity > 1 ? `${i.quantity}× ` : ""}${i.label}`).join(" + ") || "Sem produtos",
    confirmada: v.serviceStatus === "CONFIRMADA", pago: v.fin.quitado, saldoCents: v.fin.saldoCents, aguardandoPagamento: !v.fin.entradaOk,
    pronta: v.productionStatus === "PRONTA", retirada: v.fulfillmentStatus === "RETIRADA" || v.fulfillmentStatus === "ENTREGUE",
  });
  const ordenar = (x: ReturnType<typeof linha>[]) => x.sort((p, q) => (p.hora ?? 0) - (q.hora ?? 0));
  return NextResponse.json({
    podeAcessar: !enc.error,
    listaPendente, // dia (YYYY-MM-DD) cuja lista ainda não foi enviada à Amanda e ao Aurelio
    hoje: ordenar(dia.filter((v) => v.pickupDate === h && v.serviceStatus !== "RASCUNHO").map(linha)),
    amanha: ordenar(dia.filter((v) => v.pickupDate === a && v.serviceStatus !== "RASCUNHO").map(linha)),
    pendencias: { total: pend.length, urgentes: pend.filter((p) => p.prioridade === "ALTA").length, itens: pend.slice(0, 6).map((p) => ({ chave: p.chave, prioridade: p.prioridade, titulo: p.titulo })) },
  });
}
