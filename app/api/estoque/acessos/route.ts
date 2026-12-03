import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { acessoEdicaoSchema, acessoSchema } from "@/lib/estoque-validations";
import { alterarAcessoEstoque, criarAcessoEstoque, listarAcessosEstoque } from "@/lib/estoque-acessos";

// Só a Administração dá acesso ao Estoque. A senha só aparece uma vez (na criação ou na nova senha).
export const GET = rota("ADMIN", null, async () => ({ acessos: await listarAcessosEstoque(prisma) }));
export const POST = rota("ADMIN", acessoSchema, async ({ data, userId }) => transacao((tx) => criarAcessoEstoque(tx, { adminId: userId, nome: data.nome, level: data.level, usuario: data.usuario, senha: data.senha })));
export const PATCH = rota("ADMIN", acessoEdicaoSchema, async ({ data, userId }) => transacao((tx) => alterarAcessoEstoque(tx, { adminId: userId, userId: data.userId, stockAccess: data.stockAccess, status: data.status, novaSenha: data.novaSenha })));
