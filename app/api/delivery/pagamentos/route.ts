import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { pagamentoSchema } from "@/lib/delivery-validations";
import { periodoDoCiclo, registrarPagamento, resumoPagamentos, type Ciclo } from "@/lib/delivery-pagamentos";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const dia = (t: string | null | undefined) => (t && DATA.test(t) ? new Date(`${t}T00:00:00.000Z`) : undefined);
const CICLOS: Ciclo[] = ["SEG_QUI", "SEX_DOM", "SEMANA", "PERSONALIZADO"];

async function soAdminOuResponsavel() {
  const r = await requireDelivery();
  if (r.error) return { ...r, resposta: naoAutorizado() };
  if (r.level !== "ADMIN" && r.level !== "RESPONSAVEL") {
    return { ...r, resposta: NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO", message: "Os pagamentos são da Administração e do responsável pelo setor." }, { status: 403 }) };
  }
  return { ...r, resposta: null };
}

// Resumo por motoboy no ciclo escolhido (?ciclo=SEG_QUI&ref=2026-12-02 ou ?ciclo=PERSONALIZADO&de=...&ate=...).
export async function GET(req: Request) {
  const a = await soAdminOuResponsavel();
  if (a.resposta) return a.resposta;
  const { searchParams } = new URL(req.url);
  const ciclo = CICLOS.includes(searchParams.get("ciclo") as Ciclo) ? (searchParams.get("ciclo") as Ciclo) : "SEMANA";
  try {
    const de = dia(searchParams.get("de")), ate = dia(searchParams.get("ate"));
    const { de: ini, ate: fim } = periodoDoCiclo(ciclo, dia(searchParams.get("ref")) ?? dataDoExpediente(), de && ate ? { de, ate } : undefined);
    return NextResponse.json({ ciclo, ...(await resumoPagamentos(prisma, ini, fim)) });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}

export async function POST(req: Request) {
  const a = await soAdminOuResponsavel();
  if (a.resposta) return a.resposta;
  const { data, resposta } = await lerCorpo(req, pagamentoSchema);
  if (resposta) return resposta;
  const valor = parseBRL(data.amount);
  if (valor === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  try {
    const de = dia(data.de), ate = dia(data.ate);
    if (data.cycle === "PERSONALIZADO" && (!de || !ate)) throw new RegraDeliveryError("PERIODO_INVALIDO", "Informe a data inicial e a final.");
    const p = await prisma.$transaction((tx) =>
      registrarPagamento(tx, {
        userId: a.session!.user.id, motoboyId: data.motoboyId, kind: data.kind, cycle: data.cycle, refDate: dia(data.ref),
        custom: de && ate ? { de, ate } : undefined, amountCents: valor, method: data.method, evidenceId: data.evidenceId,
        note: data.note, confirmarDuplicado: data.confirmarDuplicado,
      })
    );
    return NextResponse.json(p, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
