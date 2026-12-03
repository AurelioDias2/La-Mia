import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { erro } from "@/lib/estoque-core";
import { hashDoArquivo, importarFornecedores, importarProdutos, lerCsv, lerXlsx, previaProdutos } from "@/lib/estoque-importacao";

// multipart: arquivo (.csv ou .xlsx), tipo=produtos|fornecedores, modo=previa|confirmar
export const POST = rota("GESTOR", null, async ({ req, userId }) => {
  const form = await req.formData().catch(() => null);
  const arq = form?.get("arquivo");
  if (!(arq instanceof Blob)) throw erro("SEM_ARQUIVO", "Escolha a planilha (.csv ou .xlsx).");
  if (arq.size > 6 * 1024 * 1024) throw erro("ARQUIVO_GRANDE", "Arquivo grande demais (máx. 6MB).");
  const nome = (arq as File).name ?? "planilha";
  const buf = Buffer.from(await arq.arrayBuffer());
  const plan = /\.xlsx$/i.test(nome) ? await lerXlsx(buf) : lerCsv(buf.toString("utf8"));
  const tipo = String(form?.get("tipo") ?? "produtos");
  const modo = String(form?.get("modo") ?? "previa");
  if (!plan.linhas.length) throw erro("ARQUIVO_VAZIO", "A planilha não tem linhas de dados.");
  if (plan.linhas.length > 3000) throw erro("ARQUIVO_GRANDE", "Mais de 3.000 linhas: divida a planilha em partes.");
  if (tipo === "fornecedores") return importarFornecedores(prisma, { userId, plan, fileName: nome, fileHash: hashDoArquivo(buf) });
  if (modo === "confirmar") return importarProdutos(prisma, { userId, plan, fileName: nome, fileHash: hashDoArquivo(buf) });
  const { previa, resumo } = await previaProdutos(prisma, plan);
  return { resumo, previa: previa.slice(0, 500), colunas: plan.cabecalho };
});
