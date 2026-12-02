import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { criarBairro } from "@/lib/delivery-cadastros";
import { lerTabelaBairros, planejarImportacao } from "@/lib/bairros-tabela";

const schema = z.object({ texto: z.string().min(1, "Cole a lista de bairros e taxas."), aplicar: z.boolean().default(false) });

// Importa a tabela de taxas colada pela Direção. Sem "aplicar" é só PRÉVIA (nada é gravado).
// Só cria bairros NOVOS: o que já existe com taxa diferente é mostrado, nunca sobrescrito em silêncio.
export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, schema);
  if (resposta) return resposta;

  const leitura = lerTabelaBairros(data.texto);
  const existentes = await prisma.neighborhood.findMany({ select: { name: true, aliases: true, internalFeeCents: true } });
  const plano = planejarImportacao(leitura.itens, existentes);

  let criados = 0;
  if (data.aplicar && plano.novos.length > 0) {
    try {
      await prisma.$transaction(async (tx) => {
        for (const n of plano.novos) {
          await criarBairro(tx, session!.user.id, { name: n.name, aliases: [], internalFeeCents: n.feeCents });
          criados++;
        }
      });
    } catch (e) {
      return tratarErroDelivery(e);
    }
  }
  return NextResponse.json({ ...plano, conflitos: leitura.conflitos, repetidos: leitura.repetidos, ignoradas: leitura.ignoradas, aplicado: data.aplicar, criados });
}
