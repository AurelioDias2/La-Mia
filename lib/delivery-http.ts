import { NextResponse } from "next/server";
import { parseBRL } from "@/lib/money";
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

/** Texto digitado ("8,50") → centavos. Vazio = null (campo opcional); lixo = erro com mensagem. */
export function dinheiroOpcional(t: string | null | undefined, nome: string): { ok: true; v: number | null } | { ok: false; resposta: NextResponse } {
  if (!t?.trim()) return { ok: true, v: null };
  const v = parseBRL(t);
  if (v === null) return { ok: false, resposta: NextResponse.json({ error: "VALOR_INVALIDO", message: `${nome} inválido.` }, { status: 400 }) };
  return { ok: true, v };
}

/** Cancelar, estornar e apagar são só da Administração; quem só registra pede em "Pedir correção". */
export const soAdministracao = () =>
  NextResponse.json(
    { error: "SO_ADMINISTRACAO", message: "Só a Administração cancela ou estorna. Use “Pedir correção” e explique o que está errado." },
    { status: 403 }
  );
