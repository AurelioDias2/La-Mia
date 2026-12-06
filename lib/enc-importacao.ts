// Importação de encomendas já combinadas (texto colado pela Administração) para dentro do sistema.
// Nenhum dado de cliente fica no código: o texto vem da tela de importação e é gravado só no banco.
import { Prisma, PrismaClient } from "@prisma/client";
import { carregarCatalogo, RegraEncomendaError } from "@/lib/enc-catalogo-db";
import { autorizarViolacoes, buscarDuplicidades, confirmarEncomenda, criarEncomenda, evento, gerarPalavraChave } from "@/lib/enc-pedidos";
import { normalizarPalavraChave } from "@/lib/enc-palavra-chave";
import { calcularItens, type Catalogo, type EntradaItem } from "@/lib/enc-preco";
import { isoDe, normalizarTelefone } from "@/lib/enc-tempo";

type Tx = PrismaClient | Prisma.TransactionClient;

export type PedidoImportado = {
  dataIso: string;
  minutos: number;
  nome: string;
  telefone: string | null;
  produto: "MINI" | "COOKIE65" | "COOKAO";
  sabores: { nome: string; quantidade: number }[];
  cookao: { quantidade: number; tamanhoCm: number | null; massa: string | null; recheio: string | null; saboresTexto: string | null; frutas: boolean } | null;
  embalagem: string | null;
  totalCents: number | null;
  pagoCents: number | null;
  palavraChave: string | null;
  avisos: string[];
  trecho: string;
};

const sem = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.\s]+$/g, "").replace(/\s+/g, " ").trim();
const singular = (t: string) => sem(t).replace(/ais$/, "al").replace(/s$/, "");
const reais = (t: string): number | null => { const m = t.match(/R\$\s*([\d.]+,\d{2}|\d+)/i); if (!m) return null; return Math.round(Number(m[1].replace(/\./g, "").replace(",", ".")) * 100); };
const limpa = (t: string) => t.replace(/[.\s]+$/g, "").trim();

/** Lê o texto no formato combinado (data, horário e nome, depois os dados do pedido). Nada é inventado: o que faltar vira aviso. */
export function interpretarTexto(texto: string): { pedidos: PedidoImportado[]; erros: string[] } {
  const pedidos: PedidoImportado[] = [];
  const erros: string[] = [];
  let data: string | null = null;
  let atual: PedidoImportado | null = null;
  let trecho: string[] = [];
  const fechar = () => { if (atual) { atual.trecho = trecho.join("\n"); pedidos.push(atual); } atual = null; trecho = []; };

  for (const bruto of texto.split(/\r?\n/)) {
    const l = bruto.trim();
    if (!l || /^[—–\-_=]{3,}$/.test(l)) continue;
    const d = l.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s*[–—-]/);
    if (d) { fechar(); data = `${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`; continue; }
    const h = l.match(/^(\d{1,2})\s*h\s*(\d{2})?\s*[–—-]\s*(.+)$/i);
    if (h) {
      fechar();
      if (!data) { erros.push(`Linha “${l}” sem data acima.`); continue; }
      atual = { dataIso: data, minutos: Number(h[1]) * 60 + Number(h[2] ?? 0), nome: limpa(h[3]), telefone: null, produto: "MINI", sabores: [], cookao: null, embalagem: null, totalCents: null, pagoCents: null, palavraChave: null, avisos: [], trecho: "" };
      trecho = [l];
      continue;
    }
    if (!atual) continue; // cabeçalhos e comentários antes do primeiro pedido
    trecho.push(l);
    const p: PedidoImportado = atual;
    const campo = (re: RegExp) => l.match(re)?.[1];
    const zap = campo(/^(?:whatsapp|telefone|celular)\s*:\s*(.+)$/i);
    if (zap) { p.telefone = normalizarTelefone(zap); if (!p.telefone) p.avisos.push(`Telefone “${zap}” não parece válido.`); continue; }
    const prod = campo(/^produto\s*:\s*(.+)$/i);
    if (prod) {
      const t = sem(prod);
      if (t.includes("cookao")) { p.produto = "COOKAO"; p.cookao = { quantidade: 1, tamanhoCm: null, massa: null, recheio: null, saboresTexto: null, frutas: false }; }
      else if (t.includes("65")) p.produto = "COOKIE65";
      else p.produto = "MINI";
      continue;
    }
    const emb = campo(/^embalagem\s*:\s*(.+)$/i);
    if (emb) { p.embalagem = limpa(emb); continue; }
    if (/^valor total\s*:/i.test(l)) { p.totalCents = reais(l); continue; }
    if (/^valor pago\s*:/i.test(l)) { p.pagoCents = reais(l); continue; }
    if (/^(falta cobrar|saldo restante)\s*:/i.test(l)) {
      const falta = reais(l);
      if (falta !== null && p.totalCents !== null && p.pagoCents !== null && falta !== p.totalCents - p.pagoCents) p.avisos.push("O saldo informado não bate com total menos pago.");
      continue;
    }
    if (/^pagamento\s*:/i.test(l)) { continue; } // “não informado”: nenhum pagamento é inventado
    const kw = campo(/^palavra[\s-]*chave\s*:\s*(.+)$/i);
    if (kw) { p.palavraChave = normalizarPalavraChave(limpa(kw)); continue; }
    if (/^encomenda totalmente paga/i.test(l)) continue;
    const item = l.match(/^[*•-]\s*(.+)$/);
    if (item) {
      const it = limpa(item[1]);
      const c = p.cookao;
      if (p.produto === "COOKAO" && c) {
        const kv = it.match(/^([^:]+):\s*(.+)$/);
        if (kv) {
          const k = sem(kv[1]), v = limpa(kv[2]);
          if (k.startsWith("quantidade")) c.quantidade = Number(v.match(/\d+/)?.[0] ?? 1);
          else if (k.startsWith("tamanho")) c.tamanhoCm = Number(v.match(/\d+/)?.[0]) || null;
          else if (k === "massa") c.massa = v;
          else if (k === "recheio") c.recheio = v;
          else if (k.startsWith("sabor")) c.saboresTexto = v;
          else if (k.startsWith("decora")) c.frutas = sem(v).startsWith("sim");
          else p.avisos.push(`Linha não reconhecida: “${l}”.`);
          continue;
        }
      }
      const q = it.match(/^(\d+)\s+(.+)$/);
      if (q) { p.sabores.push({ quantidade: Number(q[1]), nome: limpa(q[2]) }); continue; }
      p.avisos.push(`Linha não reconhecida: “${l}”.`);
      continue;
    }
    p.avisos.push(`Linha não reconhecida: “${l}”.`);
  }
  fechar();
  for (const p of pedidos) {
    if (p.totalCents === null) p.avisos.push("Sem valor total informado.");
    if (p.produto !== "COOKAO" && p.sabores.length === 0) p.avisos.push("Nenhum sabor informado.");
    if (p.produto === "COOKAO" && (!p.cookao || !p.cookao.tamanhoCm)) p.avisos.push("Tamanho do cookão não informado.");
  }
  if (pedidos.length === 0) erros.push("Não encontrei nenhuma encomenda no texto. Cada pedido começa com a linha “18h30 – Nome” abaixo de uma linha de data (07/12/2026 – SEGUNDA-FEIRA).");
  return { pedidos, erros };
}

export type PlanoItens = { itens: EntradaItem[]; calculadoCents: number; erros: string[]; notas: string[] };

/** Usa produtos e sabores já cadastrados. O que não existe no cardápio entra como item livre com o nome do jeito que veio, sem inventar sabor. */
export function planejarItens(cat: Catalogo, p: PedidoImportado): PlanoItens {
  const notas: string[] = [];
  const itens: EntradaItem[] = [];
  const total = p.totalCents ?? 0;
  if (p.produto === "COOKAO" && p.cookao) {
    const c = p.cookao;
    const massa = c.massa ? cat.componentes.find((x) => x.role === "MASSA" && singular(x.name) === singular(c.massa!)) : undefined;
    const recheio = c.recheio ? cat.componentes.find((x) => x.role === "RECHEIO" && singular(x.name) === singular(c.recheio!)) : undefined;
    const preco = massa && recheio ? cat.precosCookao.find((x) => x.sizeCm === c.tamanhoCm) : undefined;
    if (massa && recheio && preco && c.tamanhoCm) itens.push({ kind: "COOKAO", sizeCm: c.tamanhoCm, massaId: massa.id, recheioId: recheio.id, fruits: c.frutas, quantity: c.quantidade });
    else {
      const desc = `Cookão ${c.tamanhoCm ?? "?"} cm — ${c.saboresTexto ? `sabores: ${c.saboresTexto}` : [c.massa && `massa ${c.massa}`, c.recheio && `recheio ${c.recheio}`].filter(Boolean).join(", ")}${c.frutas ? ", com frutas" : ", sem frutas"}`;
      itens.push({ kind: "PERSONALIZADO", descricao: desc, quantity: c.quantidade, unitPriceCents: Math.round(total / Math.max(1, c.quantidade)) });
      notas.push(c.saboresTexto ? "Os sabores deste cookão vieram juntos (sem separar massa e recheio): ficou como item livre, com o texto original." : "Massa/recheio não encontrados no cardápio: ficou como item livre.");
    }
  } else {
    const kind = p.produto === "COOKIE65" ? "COOKIE65" : "MINI";
    const achados = p.sabores.map((s) => ({ s, f: cat.saboresUnit.find((x) => x.kind === kind && singular(x.name) === singular(s.nome)) }));
    if (achados.length > 0 && achados.every((a) => a.f)) itens.push({ kind, sabores: achados.map((a) => ({ saborId: a.f!.id, quantity: a.s.quantidade })) });
    else {
      const qtd = p.sabores.reduce((a, s) => a + s.quantidade, 0);
      const unit = qtd > 0 ? Math.round(total / qtd) : 0;
      const nome = kind === "MINI" ? "Mini cookie 10 g" : "Cookie 65 g";
      for (const a of achados) itens.push({ kind: "PERSONALIZADO", descricao: `${nome} — ${a.f ? a.f.name : a.s.nome}`, quantity: a.s.quantidade, unitPriceCents: unit });
      const faltam = achados.filter((a) => !a.f).map((a) => a.s.nome);
      notas.push(`Sabor${faltam.length > 1 ? "es" : ""} fora do cardápio cadastrado (${faltam.join(", ")}): todos os sabores ficaram como itens livres, com valor dividido igualmente para fechar o total informado.`);
    }
  }
  const r = itens.length ? calcularItens(cat, itens) : { totalCents: 0, erros: ["Nenhum item."], linhas: [] };
  return { itens, calculadoCents: r.totalCents, erros: r.erros, notas };
}

export type ResultadoPrevia = { pedido: PedidoImportado; plano: PlanoItens; duplicada: { id: string; number: number } | null; resolvidoComoPersonalizado: boolean; divergencia: { cardapioCents: number; informadoCents: number } | null };

export async function previaImportacao(tx: Tx, texto: string) {
  const { pedidos, erros } = interpretarTexto(texto);
  const cat = await carregarCatalogo(tx);
  const itens: ResultadoPrevia[] = [];
  for (const pedido of pedidos) {
    const plano = planejarItens(cat, pedido);
    const dups = await buscarDuplicidades(tx, { phone: pedido.telefone, customerName: pedido.nome, dataIso: pedido.dataIso, totalCents: pedido.totalCents ?? undefined, keyword: pedido.palavraChave });
    // só é repetida a que tem a mesma data e (mesmo telefone ou nome) ou a mesma palavra-chave; outro pedido do mesmo cliente em outra data é válido
    const dup = dups.find((c) => (c.pickupDate === pedido.dataIso && (c.motivos.includes("mesmo telefone") || c.motivos.includes("nome parecido"))) || c.motivos.includes("mesma palavra-chave"));
    const divergente = pedido.totalCents !== null && plano.calculadoCents !== pedido.totalCents;
    itens.push({ pedido, plano, duplicada: dup ? { id: dup.id, number: dup.number } : null, resolvidoComoPersonalizado: plano.itens.some((i) => i.kind === "PERSONALIZADO"), divergencia: divergente ? { cardapioCents: plano.calculadoCents, informadoCents: pedido.totalCents! } : null });
  }
  return { itens, erros };
}

export type ResumoCriada = { numero: number; id: string; cliente: string; dataIso: string; minutos: number; totalCents: number; pagoCents: number; saldoCents: number; palavraChave: string | null; situacao: string };

/** Cria as encomendas (registros históricos: datas, horários e valores exatamente como informados). Pula as que já existem. */
export async function importarEncomendas(tx: Tx, p: { userId: string; texto: string }) {
  const previa = await previaImportacao(tx, p.texto);
  if (previa.erros.length) throw new RegraEncomendaError("IMPORTACAO", previa.erros.join(" "));
  const criadas: ResumoCriada[] = [];
  const puladas: { cliente: string; dataIso: string; numeroExistente: number }[] = [];
  for (const it of previa.itens) {
    const e = it.pedido;
    if (it.duplicada) { puladas.push({ cliente: e.nome, dataIso: e.dataIso, numeroExistente: it.duplicada.number }); continue; }
    if (e.totalCents === null) throw new RegraEncomendaError("IMPORTACAO", `${e.nome}: sem valor total informado.`);
    if (it.plano.erros.length) throw new RegraEncomendaError("IMPORTACAO", `${e.nome}: ${it.plano.erros.join(" ")}`);
    const keyword = e.palavraChave ?? (await gerarPalavraChave(tx)); // pedidos sem palavra-chave ganham uma exclusiva
    const r = await criarEncomenda(tx, {
      userId: p.userId, attendantId: null, attendantName: "Importado pela Administração", itens: it.plano.itens, customerName: e.nome, phone: e.telefone, dataIso: e.dataIso, minutos: e.minutos,
      modality: "RETIRADA", embalagem: e.embalagem, originalForm: e.trecho, informedTotalCents: e.totalCents, historical: true, keyword, ehAdmin: true, podeEspecial: true,
    });
    await autorizarViolacoes(tx, r.id, p.userId, "Encomenda combinada antes, importada pela Administração (data/horário mantidos como informados).");
    if (it.plano.calculadoCents !== e.totalCents) {
      await tx.orderAuthorization.create({ data: { orderId: r.id, rule: "PRECO", justification: "Valor combinado com o cliente mantido na importação.", requestedById: p.userId, status: "APROVADA", decidedById: p.userId, decidedAt: new Date(), decisionNote: "Importação: valor informado mantido.", valueCents: e.totalCents } });
      await tx.customOrder.update({ where: { id: r.id }, data: { totalCents: e.totalCents, version: { increment: 1 } } });
      await evento(tx, r.id, "VALOR_MANTIDO", p.userId, { before: { cardapio: it.plano.calculadoCents }, after: { informado: e.totalCents } });
    }
    for (const n of it.plano.notas) await evento(tx, r.id, "IMPORTACAO_NOTA", p.userId, { note: n });
    if (e.pagoCents && e.pagoCents > 0) {
      await tx.orderPayment.create({ data: { orderId: r.id, method: "NAO_INFORMADO", amountCents: e.pagoCents, state: "CONFIRMADO", confirmedCents: e.pagoCents, confirmedById: p.userId, confirmedAt: new Date(), receivedById: p.userId, note: "Valor recebido informado na importação; a forma de pagamento não foi informada." } });
      await evento(tx, r.id, "PAGAMENTO_IMPORTADO", p.userId, { after: { valor: e.pagoCents } });
    }
    await confirmarEncomenda(tx, { id: r.id, userId: p.userId, automatica: true });
    const o = await tx.customOrder.findUniqueOrThrow({ where: { id: r.id } });
    criadas.push({ numero: o.number, id: o.id, cliente: e.nome, dataIso: isoDe(o.pickupDate!), minutos: o.pickupMin!, totalCents: o.totalCents, pagoCents: e.pagoCents ?? 0, saldoCents: Math.max(0, o.totalCents - (e.pagoCents ?? 0)), palavraChave: o.keyword, situacao: o.serviceStatus });
  }
  return { criadas, puladas };
}
