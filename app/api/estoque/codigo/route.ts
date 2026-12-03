import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { buscarItens, itemPorCodigo } from "@/lib/estoque-itens";
import { veCustos } from "@/lib/estoque-permissoes";

// O leitor (câmera ou USB) manda o código: se já existe abre a ficha; se não, a tela abre o cadastro.
export const GET = rota("OPERADOR", null, async ({ url, nivel }) => {
  const code = (url.searchParams.get("code") ?? "").trim();
  if (!code) return { item: null };
  const it = await itemPorCodigo(prisma, code);
  if (!it) return { item: null, code };
  const [linha] = await buscarItens(prisma, { q: it.internalCode, ativo: "TODOS", limite: 1 }, veCustos(nivel));
  return { item: linha ?? null, code };
});
