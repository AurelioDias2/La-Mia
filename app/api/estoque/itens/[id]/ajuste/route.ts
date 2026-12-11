import { rota, transacao } from "@/lib/estoque-http";
import { ajusteQuantidadeSchema } from "@/lib/estoque-validations";
import { ajustarQuantidade } from "@/lib/estoque-ajuste";

// Só a Administração corrige a quantidade direto (os demais pedem uma correção do lançamento ou fazem inventário).
export const POST = rota("ADMIN", ajusteQuantidadeSchema, async ({ params, data, userId }) => transacao((tx) => ajustarQuantidade(tx, { userId, itemId: params.id, locationId: data.locationId, novaQuantidade: data.novaQuantidade, motivo: data.motivo })));
