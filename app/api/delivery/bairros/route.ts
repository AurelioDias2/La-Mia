import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery, requireDirector } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { bairroSchema } from "@/lib/delivery-validations";
import { criarBairro } from "@/lib/delivery-cadastros";
import { buscarBairros } from "@/lib/bairros";
import { parseBRL } from "@/lib/money";

// Consulta (operador e admin). ?q= busca com sugestões; ?todos=1 inclui inativos (admin).
export async function GET(req: Request) {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();

  const { searchParams } = new URL(req.url);
  const incluirInativos = searchParams.get("todos") === "1" && level === "ADMIN";
  const lista = await prisma.neighborhood.findMany({
    where: incluirInativos ? undefined : { active: true },
    orderBy: { name: "asc" },
  });
  const q = searchParams.get("q");
  return NextResponse.json(q ? buscarBairros(lista, q) : lista);
}

// Só a Administração cria/altera a tabela oficial de taxas.
export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();

  const parsed = bairroSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "DADOS_INVALIDOS", message: parsed.error.issues[0].message }, { status: 400 });
  }
  const fee = parseBRL(parsed.data.fee);
  if (fee === null) return NextResponse.json({ error: "DADOS_INVALIDOS", message: "Taxa inválida." }, { status: 400 });

  try {
    return NextResponse.json(
      await criarBairro(prisma, session!.user.id, { name: parsed.data.name, aliases: parsed.data.aliases, internalFeeCents: fee }),
      { status: 201 }
    );
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
