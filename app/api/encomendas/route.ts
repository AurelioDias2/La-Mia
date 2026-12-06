import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { buscarDuplicidades, criarEncomenda } from "@/lib/enc-pedidos";
import { listarEncomendas } from "@/lib/enc-agenda";
import { calcularItens } from "@/lib/enc-preco";
import { carregarCatalogo } from "@/lib/enc-catalogo-db";
import { novaEncomendaSchema } from "@/lib/enc-validations";

export async function GET(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const u = new URL(req.url).searchParams;
  const iso = (k: string) => { const v = u.get(k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined; };
  try {
    const itens = await listarEncomendas(prisma, {
      de: iso("de"), ate: iso("ate"), q: u.get("q") ?? undefined, situacao: u.get("situacao") ?? undefined, atendenteId: u.get("atendente") ?? undefined,
      pagamento: (u.get("pagamento") as any) ?? undefined, producao: u.get("producao") ?? undefined, finalizacao: u.get("finalizacao") ?? undefined, produto: (u.get("produto") as any) ?? undefined,
      incluirCanceladas: u.get("canceladas") === "1",
    });
    return NextResponse.json({ itens });
  } catch (e) { return tratarErroEnc(e); }
}

export async function POST(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, novaEncomendaSchema);
  if (l.resposta) return l.resposta;
  const d = l.data;
  try {
    const cat = await carregarCatalogo(prisma);
    const total = d.itens.length ? calcularItens(cat, d.itens).totalCents : 0;
    if (!d.ignorarDuplicidade) {
      const dups = await buscarDuplicidades(prisma, { phone: d.phone, customerName: d.customerName, dataIso: d.dataIso, totalCents: total });
      if (dups.length) return NextResponse.json({ error: "DUPLICIDADE", message: "Já existe uma encomenda parecida. Escolha o que fazer antes de cadastrar outra.", candidatas: dups }, { status: 409 });
    }
    const r = await prisma.$transaction((tx) => criarEncomenda(tx, {
      userId: g.userId, attendantId: g.userId, attendantName: d.attendantName, itens: d.itens, customerName: d.customerName, phone: d.phone, dataIso: d.dataIso, minutos: d.horario, modality: d.modality, notes: d.notes,
      ehAdmin: g.level === "ADMIN", originalForm: d.originalForm, aiExtraction: d.aiExtraction, aiStatus: d.aiStatus, informedTotalCents: d.informedTotalCents, forcarRascunho: d.forcarRascunho,
    }));
    return NextResponse.json(r, { status: 201 });
  } catch (e) { return tratarErroEnc(e); }
}
