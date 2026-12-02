import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { RegraDeliveryError } from "@/lib/delivery-shift";
import { EvidenciaInvalidaError } from "@/lib/storage";

export const naoAutorizado = () => NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO" }, { status: 401 });

/** Converte erros de regra em respostas claras; o que não for esperado sobe (500). */
export function tratarErroDelivery(e: unknown) {
  if (e instanceof RegraDeliveryError) {
    return NextResponse.json({ error: e.codigo, message: e.message }, { status: 409 });
  }
  if (e instanceof EvidenciaInvalidaError) {
    return NextResponse.json({ error: "FOTO_INVALIDA", message: e.message }, { status: 400 });
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    // Corrida: dois cliques/duas pessoas ao mesmo tempo bateram na trava única.
    return NextResponse.json(
      { error: "REGISTRO_DUPLICADO", message: "Esse registro já existe (ou acabou de ser criado por outra pessoa)." },
      { status: 409 }
    );
  }
  throw e;
}

import type { ZodTypeAny, z } from "zod";

/** Lê o JSON e valida; devolve { data } ou { resposta } (400 com a primeira mensagem clara). */
export async function lerCorpo<S extends ZodTypeAny>(req: Request, schema: S): Promise<{ data: z.infer<S>; resposta?: undefined } | { data?: undefined; resposta: NextResponse }> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return { resposta: NextResponse.json({ error: "DADOS_INVALIDOS", message: parsed.error.issues[0]?.message ?? "Dados inválidos." }, { status: 400 }) };
  }
  return { data: parsed.data };
}
