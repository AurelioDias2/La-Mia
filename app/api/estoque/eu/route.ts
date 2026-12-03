import { rota } from "@/lib/estoque-http";
export const GET = rota("OPERADOR", null, async ({ nivel }) => ({ nivel }));
