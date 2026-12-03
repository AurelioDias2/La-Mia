import { rota, transacao } from "@/lib/estoque-http";
import { carregarDemo, removerDemo } from "@/lib/estoque-demo";

export const POST = rota("ADMIN", null, async ({ userId }) => transacao((tx) => carregarDemo(tx, userId)));
export const DELETE = rota("ADMIN", null, async () => transacao((tx) => removerDemo(tx)));
