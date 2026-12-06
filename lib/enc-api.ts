import { NextResponse } from "next/server";
import { requireEncomendas } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import type { NivelEnc } from "@/lib/enc-pedidos";

export { lerCorpo, tratarErroDelivery as tratarErroEnc } from "@/lib/delivery-http";

/** Porteiro das rotas de Encomendas: confere login E nível no servidor (não só no menu). */
export async function exigir(minimo: NivelEnc = "OPERACIONAL") {
  const r = await requireEncomendas();
  if (r.error) return { resposta: naoAutorizado() } as const;
  if (r.trocarSenha) return { resposta: NextResponse.json({ error: "TROCAR_SENHA", message: "Troque a sua senha antes de continuar." }, { status: 403 }) } as const;
  const level = r.level as NivelEnc;
  if (minimo === "ADMIN" && level !== "ADMIN") return { resposta: NextResponse.json({ error: "SO_ADMINISTRACAO", message: "Só a Administração pode fazer isso." }, { status: 403 }) } as const;
  if (minimo === "RESPONSAVEL" && level === "OPERACIONAL") return { resposta: NextResponse.json({ error: "SEM_PERMISSAO", message: "Só a Administração ou o responsável pode fazer isso." }, { status: 403 }) } as const;
  return { userId: r.session!.user.id, level, nome: r.session!.user.name ?? "", especial: r.especial === true } as const;
}
