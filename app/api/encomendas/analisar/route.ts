import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { carregarCatalogo, configDeRegras } from "@/lib/enc-catalogo-db";
import { chamarClaudeComTexto, iaEncomendasDisponivel } from "@/lib/claude-texto";
import { lerFormulario, montarRascunho } from "@/lib/enc-leitura";
import { calcularItens } from "@/lib/enc-preco";
import { entradaMinima, validarAgendamento } from "@/lib/enc-regras";
import { buscarDuplicidades } from "@/lib/enc-pedidos";
import { dataDoExpediente } from "@/lib/delivery-date";
import { dataDeIso } from "@/lib/enc-tempo";

export const maxDuration = 60;

// "Analisar formulário": lê o texto colado (IA se houver, senão regras), calcula pelo cardápio, valida e procura duplicidade. Não grava.
const schema = z.object({ texto: z.string().trim().min(5, "Cole o formulário do cliente.").max(10000) });
export async function POST(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    const [cat, cfg] = await Promise.all([carregarCatalogo(prisma), configDeRegras(prisma)]);
    const lido = await lerFormulario(l.data.texto, iaEncomendasDisponivel() ? chamarClaudeComTexto : null);
    const hoje = dataDoExpediente();
    const rascunho = montarRascunho(lido.leitura, cat, hoje);
    const preco = rascunho.itens.length ? calcularItens(cat, rascunho.itens) : { linhas: [], totalCents: 0, erros: [] as string[] };
    const violacoes = rascunho.dataIso ? validarAgendamento(cfg, { data: dataDeIso(rascunho.dataIso), minutos: rascunho.minutos, hoje }) : [];
    const duplicidades = await buscarDuplicidades(prisma, { phone: rascunho.telefone, customerName: rascunho.nome, dataIso: rascunho.dataIso, totalCents: preco.totalCents });
    return NextResponse.json({
      rascunho, preco: { ...preco, entradaCents: entradaMinima(preco.totalCents, cfg.depositPercent), depositPercent: cfg.depositPercent }, violacoes, duplicidades,
      ia: { status: lido.iaStatus, erro: lido.erroIA ?? null, bruto: lido.iaBruto }, divergenciaDePreco: rascunho.valorInformadoCents !== null && preco.totalCents > 0 && rascunho.valorInformadoCents !== preco.totalCents,
    });
  } catch (e) { return tratarErroEnc(e); }
}
