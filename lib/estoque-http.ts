import { NextResponse } from "next/server";
import { z, type ZodTypeAny } from "zod";
import { prisma } from "@/lib/prisma";
import { requireEstoque, type NivelEstoque } from "@/lib/estoque-permissoes";
import { CodigoExistenteError, ItemParecidoError } from "@/lib/estoque-itens";
import { NotaDuplicadaError } from "@/lib/estoque-notas";
import { UnidadeIncompativelError, lerQuantidade } from "@/lib/estoque-unidades";
import { tratarErroDelivery } from "@/lib/delivery-http";

const CAMPOS: Record<string, string> = {
  minQty: "Estoque mínimo", targetQty: "Estoque-alvo", safetyQty: "Margem de segurança", costCents: "Custo", saldoInicial: "Quanto tem agora", packagings: "Apresentação de compra",
  quantity: "Quantidade", expiresAt: "Validade", name: "Nome", maxQty: "Estoque máximo", criticalQty: "Estoque crítico", correctQty: "Quantidade certa", receivedQty: "Quantidade recebida",
};
/** Diz QUAL campo está errado (“Estoque mínimo: Quantidade inválida.”), pra quem preenche saber onde corrigir. */
function mensagemDoErro(i: z.ZodIssue | undefined) {
  if (!i) return "Dados inválidos.";
  const campo = [...i.path].reverse().map(String).find((p) => CAMPOS[p]) ?? (i.path.map(String).find((p) => CAMPOS[p]));
  const dedicado = i.path.includes("saldoInicial") ? CAMPOS.saldoInicial : i.path.includes("packagings") ? CAMPOS.packagings : campo ? CAMPOS[campo] : null;
  return dedicado ? `${dedicado}: ${i.message}` : i.message;
}

const ORDEM: Record<NivelEstoque, number> = { OPERADOR: 1, PRODUCAO: 2, GESTOR: 3, ADMIN: 4 };

export type Ctx<S extends ZodTypeAny | null> = {
  req: Request;
  userId: string;
  nivel: NivelEstoque;
  url: URL;
  params: Record<string, string>;
  data: S extends ZodTypeAny ? z.infer<S> : undefined;
};

/** Quantidade digitada ("1,5") ou número → Decimal positivo ou zero (a regra de > 0 fica na operação). */
export const zQtd = z.union([z.string(), z.number()]).transform((v, ctx) => {
  const d = lerQuantidade(v);
  if (!d) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Quantidade inválida." }); return z.NEVER; }
  return d;
});
export const zQtdOpc = z.union([z.string(), z.number(), z.null()]).optional().transform((v, ctx) => {
  if (v === null || v === undefined || v === "") return null;
  const d = lerQuantidade(v);
  if (!d) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Quantidade inválida." }); return z.NEVER; }
  return d;
});
export const zUnidade = z.enum(["KG", "G", "L", "ML", "UN"]);
export const zDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");

/**
 * Embrulha uma rota do Estoque: confere o login e o nível (no banco, a cada chamada), valida o corpo e traduz os erros de regra.
 * `minimo` é o menor nível que pode usar a rota — o servidor sempre valida, a tela só esconde botões.
 */
export function rota<S extends ZodTypeAny | null = null>(minimo: NivelEstoque, schema: S, fn: (c: Ctx<S>) => Promise<unknown>) {
  return async (req: Request, ctx: { params: Record<string, string> } = { params: {} }) => {
    const { session, nivel, error, ...resto } = await requireEstoque();
    if (error || !session || !nivel) return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO" }, { status: 401 });
    if ((resto as { trocarSenha?: boolean }).trocarSenha) return NextResponse.json({ error: "TROCAR_SENHA", message: "Troque a senha temporária para continuar." }, { status: 403 });
    if (ORDEM[nivel] < ORDEM[minimo]) {
      return NextResponse.json({ error: "SEM_PERMISSAO", message: minimo === "ADMIN" ? "Só a Administração faz isso." : minimo === "GESTOR" ? "Só o Gestor ou a Administração faz isso." : "Seu acesso não permite essa ação." }, { status: 403 });
    }
    let data: unknown;
    if (schema) {
      const parsed = schema.safeParse(await req.json().catch(() => null));
      if (!parsed.success) return NextResponse.json({ error: "DADOS_INVALIDOS", message: mensagemDoErro(parsed.error.issues[0]) }, { status: 400 });
      data = parsed.data;
    }
    try {
      const out = await fn({ req, userId: session.user.id, nivel, url: new URL(req.url), params: ctx.params, data: data as Ctx<S>["data"] });
      if (out instanceof Response) return out;
      return NextResponse.json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof CodigoExistenteError) return NextResponse.json({ error: e.codigo, message: e.message, itemId: e.itemId }, { status: 409 });
      if (e instanceof ItemParecidoError) return NextResponse.json({ error: e.codigo, message: e.message, itemId: e.itemId }, { status: 409 });
      if (e instanceof NotaDuplicadaError) return NextResponse.json({ error: e.codigo, message: e.message, notaId: e.notaId, statusNota: e.statusNota }, { status: 409 });
      if (e instanceof UnidadeIncompativelError) return NextResponse.json({ error: "UNIDADE_INCOMPATIVEL", message: e.message }, { status: 409 });
      return tratarErroDelivery(e);
    }
  };
}

export const transacao = <R,>(fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<R>) => prisma.$transaction(fn, { timeout: 30000 });
