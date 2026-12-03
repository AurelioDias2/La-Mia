import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { fornecedorSchema, vinculoSchema } from "@/lib/estoque-validations";
import { salvarFornecedor, vincularItemFornecedor } from "@/lib/estoque-compras";
import { veCustos } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ nivel }) => {
  const fs = await prisma.stockSupplier.findMany({ orderBy: { name: "asc" }, include: { items: { include: { item: true, packaging: true } } } });
  return { fornecedores: fs.map((f) => ({ id: f.id, name: f.name, contact: f.contact, phone: f.phone, email: f.email, notes: f.notes, leadTimeDays: f.leadTimeDays, active: f.active, itens: f.items.map((i) => ({ itemId: i.itemId, nome: i.item.name, preferido: i.preferred, precoCents: veCustos(nivel) ? i.priceCents : null, embalagem: i.packaging?.name ?? null })) })) };
});
export const POST = rota("GESTOR", fornecedorSchema, async ({ data, userId }) => transacao((tx) => salvarFornecedor(tx, { userId, ...data })));
export const PUT = rota("GESTOR", vinculoSchema, async ({ data, userId }) => { await transacao((tx) => vincularItemFornecedor(tx, { userId, ...data })); });
