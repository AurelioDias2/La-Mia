import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { ajusteTotalDiaRemoverSchema, ajusteTotalDiaSchema } from "@/lib/delivery-validations";
import { definirTotalDoDia, removerAjusteDoDia } from "@/lib/delivery-ajuste-total";
import { parseBRL } from "@/lib/money";

// Mudar o TOTAL de um motoboy num dia: só a Administração (a Direção). Responsável pelo setor e equipe não.
async function soDirecao() {
  const r = await requireDelivery();
  if (r.error) return { r, resposta: naoAutorizado() };
  if (r.level !== "ADMIN") return { r, resposta: NextResponse.json({ error: "SO_ADMINISTRACAO", message: "Só a Administração muda o valor do total do motoboy." }, { status: 403 }) };
  return { r, resposta: null };
}

export async function POST(req: Request) {
  const { r, resposta } = await soDirecao();
  if (resposta) return resposta;
  const lido = await lerCorpo(req, ajusteTotalDiaSchema);
  if (lido.resposta) return lido.resposta;
  const total = parseBRL(lido.data.total);
  if (total === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  try {
    const out = await prisma.$transaction((tx) =>
      definirTotalDoDia(tx, { userId: r.session!.user.id, data: new Date(`${lido.data.data}T00:00:00.000Z`), motoboyId: lido.data.motoboyId, totalCents: total, motivo: lido.data.motivo })
    );
    return NextResponse.json(out);
  } catch (e) {
    return tratarErroDelivery(e);
  }
}

// Volta o total do dia para o valor que o sistema calculou.
export async function DELETE(req: Request) {
  const { r, resposta } = await soDirecao();
  if (resposta) return resposta;
  const lido = await lerCorpo(req, ajusteTotalDiaRemoverSchema);
  if (lido.resposta) return lido.resposta;
  try {
    await prisma.$transaction((tx) =>
      removerAjusteDoDia(tx, { userId: r.session!.user.id, data: new Date(`${lido.data.data}T00:00:00.000Z`), motoboyId: lido.data.motoboyId, motivo: lido.data.motivo })
    );
    return NextResponse.json({ ok: true });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
