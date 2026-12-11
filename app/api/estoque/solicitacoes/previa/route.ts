import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { previaExclusaoItem } from "@/lib/estoque-solicitacoes";
import { erro } from "@/lib/estoque-core";

// Mostra à Administração o que existe ligado ao produto, antes de ela confirmar a exclusão.
export const GET = rota("ADMIN", null, async ({ url }) => {
  const id = url.searchParams.get("itemId");
  if (!id) throw erro("ALVO_OBRIGATORIO", "Escolha o produto.");
  return previaExclusaoItem(prisma, id);
});
