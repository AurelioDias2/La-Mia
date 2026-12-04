import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { painelAdmin } from "@/lib/estoque-painel";

export const GET = rota("GESTOR", null, async ({ url }) => {
  const g = (k: string) => url.searchParams.get(k) || null;
  return painelAdmin(prisma, { de: g("de"), ate: g("ate"), locationId: g("locationId"), category: g("category"), supplierId: g("supplierId") });
});
