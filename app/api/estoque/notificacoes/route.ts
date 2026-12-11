import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { listarNotificacoes, marcarLidas } from "@/lib/estoque-notificacoes";
import { ehAdmin, podeGerir } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ userId, nivel }) => listarNotificacoes(prisma, { userId, gestor: podeGerir(nivel), admin: ehAdmin(nivel) }));
export const POST = rota("OPERADOR", z.object({ keys: z.array(z.string()).min(1).max(500) }), async ({ data, userId }) => { await transacao((tx) => marcarLidas(tx, userId, data.keys)); });
