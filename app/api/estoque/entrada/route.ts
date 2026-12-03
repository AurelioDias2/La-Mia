import { rota, transacao } from "@/lib/estoque-http";
import { entradaSchema } from "@/lib/estoque-validations";
import { registrarEntrada } from "@/lib/estoque-core";
import { podeGerir } from "@/lib/estoque-permissoes";
import { erro } from "@/lib/estoque-core";

const dia = (t?: string | null) => (t ? new Date(`${t}T00:00:00.000Z`) : null);
export const POST = rota("OPERADOR", entradaSchema, async ({ data, userId, nivel }) => {
  if (!podeGerir(nivel) && data.linhas.some((l) => l.costCents !== null)) throw erro("SO_GESTOR", "Só o Gestor informa custo.");
  const r = await transacao((tx) => registrarEntrada(tx, { userId, locationId: data.locationId, origin: data.origin, operationalDate: data.dia, chave: data.chave, linhas: data.linhas.map((l) => ({ itemId: l.itemId, quantity: l.quantity, unit: l.unit, costCents: l.costCents, lotCode: l.lotCode, expiresAt: dia(l.expiresAt), loteStatus: l.loteStatus, note: l.note })) }));
  return { ok: true, repetido: r.repetido, linhas: r.criados.length };
});
