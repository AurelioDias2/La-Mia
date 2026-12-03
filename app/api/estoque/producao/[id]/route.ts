import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { ordemAcaoSchema } from "@/lib/estoque-validations";
import { aprovarOrdem, cancelarOrdem, concluirOrdem, estornarProducao, rastreioDaOrdem } from "@/lib/estoque-producao";
import { podeGerir } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ params }) => ({ rastreio: await rastreioDaOrdem(prisma, params.id) }));
export const POST = rota("PRODUCAO", ordemAcaoSchema, async ({ params, data, userId, nivel }) => {
  if (data.acao === "aprovar") return transacao((tx) => aprovarOrdem(tx, { orderId: params.id, userId }));
  if (data.acao === "cancelar") { await transacao((tx) => cancelarOrdem(tx, { orderId: params.id, userId })); return { ok: true }; }
  if (data.acao === "estornar") {
    if (!podeGerir(nivel)) return NextResponse.json({ error: "SEM_PERMISSAO", message: "Só o Gestor ou a Administração estorna uma produção." }, { status: 403 });
    await transacao((tx) => estornarProducao(tx, { orderId: params.id, userId, motivo: data.motivo }));
    return { ok: true };
  }
  return transacao((tx) => concluirOrdem(tx, { orderId: params.id, userId, rendimentoReal: data.rendimentoReal, consumos: data.consumos, motivoDiferenca: data.motivoDiferenca, validade: data.validade ? new Date(`${data.validade}T00:00:00.000Z`) : null, loteCodigo: data.loteCodigo }));
});
