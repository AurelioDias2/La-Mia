import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, tratarErroEnc } from "@/lib/enc-api";
import { carregarCatalogo, configDeRegras } from "@/lib/enc-catalogo-db";
import { FORMULARIO_COOKAO, FORMULARIO_UNITARIOS } from "@/lib/enc-mensagens";
import { descreverJanela } from "@/lib/enc-regras";
import { comAgendasFechadas } from "@/lib/enc-agenda-fechada";

// Cardápio ATIVO + regras (horários, entrada, antecedência) para consulta, calculadora e formulários. Funcionário só lê.
export async function GET() {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  try {
    const [catalogo, regrasBase, produtos] = await Promise.all([carregarCatalogo(prisma), configDeRegras(prisma), prisma.orderProduct.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } })]);
    const regras = await comAgendasFechadas(prisma, regrasBase); // dia com a agenda fechada aparece como data indisponível
    return NextResponse.json({ catalogo, regras, janela: descreverJanela(regras), produtos: produtos.map((p) => ({ slug: p.slug, name: p.name, kind: p.kind, description: p.description, minUnits: p.minUnits, minPerFlavor: p.minPerFlavor })), formularios: { cookao: FORMULARIO_COOKAO, unitarios: FORMULARIO_UNITARIOS }, nivel: g.level, especial: g.especial });
  } catch (e) { return tratarErroEnc(e); }
}
