import { createHash } from "crypto";
import type { OrderModality, OrderProductKind } from "@prisma/client";
import { formatBRL } from "@/lib/money";
import type { ResumoFinanceiro } from "@/lib/enc-financeiro";
import { brDe, diaDaSemana, DIAS_SEMANA, horaCurta, telefoneBonito } from "@/lib/enc-tempo";

export type ItemMsg = {
  kind: OrderProductKind;
  label: string;
  sizeCm: number | null;
  category: "TRADICIONAL" | "ESPECIAL" | null;
  massa: string | null;
  recheio: string | null;
  flavor: string | null;
  quantity: number;
  fruits: boolean;
  unitPriceCents: number;
  totalCents: number;
};
export type PedidoMsg = {
  number: number;
  /** atendente que pegou a encomenda (nome digitado) */
  atendente?: string | null;
  embalagem?: string | null;
  especial?: "PATROCINIO" | "PARCERIA" | "PAGO_DIRETO_DONA" | null;
  customerName: string;
  phone: string;
  pickupDate: Date;
  pickupMin: number;
  modality: OrderModality;
  keyword: string | null;
  notes: string | null;
  /** horário que o cliente pediu quando o sistema ajustou para dentro da janela de retirada */
  horarioPedidoMin?: number | null;
  confirmada?: boolean;
  totalCents: number;
  items: ItemMsg[];
  fin: ResumoFinanceiro;
};

// ---------------------------------------------------------------- formulários para o cliente (WhatsApp)

export const FORMULARIO_COOKAO = `🍪 FORMULÁRIO DE ENCOMENDA — LA MIA DOLCE VITA

Nome completo:
Telefone/WhatsApp:
Data da retirada:
Horário da retirada:
Produto: Cookão
Tamanho: 20 cm ou 25 cm
Sabor da massa:
Sabor do recheio:
Decoração com frutas: Sim ou Não
Observações:`;

export const FORMULARIO_UNITARIOS = `🍪 FORMULÁRIO DE ENCOMENDA — LA MIA DOLCE VITA

Nome completo:
Telefone/WhatsApp:
Data da retirada:
Horário da retirada:
Produto: Mini Cookies de 10 g ou Cookies de 65 g
Quantidade total:
Sabores escolhidos e quantidade de cada sabor:
Observações:`;

// ---------------------------------------------------------------- texto de um pedido

const nomeCookao = (i: ItemMsg) => `Cookão ${i.category === "ESPECIAL" ? "especial" : "tradicional"} ${i.sizeCm} cm`;

/** Linhas de produto do pedido, sem valores (cronograma e produção). */
export function linhasDeProduto(items: ItemMsg[]): string[] {
  const out: string[] = [];
  for (const i of items.filter((x) => x.kind === "COOKAO")) {
    out.push(`Produto: ${i.quantity > 1 ? `${i.quantity} × ` : ""}${nomeCookao(i)}`);
    out.push(`Massa: ${i.massa}`);
    out.push(`Recheio: ${i.recheio}`);
    out.push(`Decoração com frutas: ${i.fruits ? "Sim" : "Não"}`);
  }
  for (const k of ["MINI", "COOKIE65"] as const) {
    const grupo = items.filter((x) => x.kind === k);
    if (grupo.length === 0) continue;
    const total = grupo.reduce((a, x) => a + x.quantity, 0);
    out.push(`Produto: ${total} ${k === "MINI" ? "mini cookies de 10 g" : "cookies de 65 g"}`);
    for (const g of grupo) out.push(`${g.quantity} ${g.flavor}`);
  }
  for (const i of items.filter((x) => x.kind === "PERSONALIZADO")) out.push(`Produto: ${i.quantity} × ${i.label}`);
  return out;
}

export const horaDoPedido = (p: { pickupMin: number }) => horaCurta(p.pickupMin);

// ---------------------------------------------------------------- cronograma (interno: sem emoji, sem total, sem entrada)

export function textoCronograma(data: Date, pedidos: PedidoMsg[]): string {
  const ordenados = [...pedidos].sort((a, b) => a.pickupMin - b.pickupMin || a.number - b.number);
  const blocos = ordenados.map((p) => {
    const l: string[] = [horaCurta(p.pickupMin), `Cliente: ${p.customerName}`, `WhatsApp: ${telefoneBonito(p.phone)}`];
    l.push(...linhasDeProduto(p.items));
    if (p.modality === "ENTREGA") l.push("Modalidade: entrega autorizada pela Administração");
    if (p.notes?.trim()) l.push(`Observações: ${p.notes.trim()}`);
    if (p.keyword) l.push(`Palavra-chave: ${p.keyword}`);
    l.push(p.fin.saldoCents > 0 ? `Falta cobrar: ${formatBRL(p.fin.saldoCents)}.` : "Encomenda paga.");
    return l.join("\n");
  });
  const cab = `CRONOGRAMA DE ENCOMENDAS — ${brDe(data)} (${DIAS_SEMANA[diaDaSemana(data)]})`;
  return blocos.length === 0 ? `${cab}\n\nNenhuma encomenda confirmada para este dia.` : `${cab}\n\n${blocos.join("\n\n")}`;
}

export const hashTexto = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 32);

// ---------------------------------------------------------------- resumo de produção (sem valores)

export type ResumoProducao = {
  mini: { sabor: string; quantidade: number }[];
  cookies65: { sabor: string; quantidade: number }[];
  cookoes: { descricao: string; quantidade: number }[];
  comFrutas: { numero: number; cliente: string; hora: string; descricao: string }[];
  personalizados: { descricao: string; quantidade: number }[];
};

export function resumoDeProducao(pedidos: PedidoMsg[]): ResumoProducao {
  const mini = new Map<string, number>();
  const c65 = new Map<string, number>();
  const cook = new Map<string, number>();
  const frutas: ResumoProducao["comFrutas"] = [];
  const pers = new Map<string, number>();
  for (const p of pedidos) {
    for (const i of p.items) {
      if (i.kind === "MINI") mini.set(i.flavor!, (mini.get(i.flavor!) ?? 0) + i.quantity);
      else if (i.kind === "COOKIE65") c65.set(i.flavor!, (c65.get(i.flavor!) ?? 0) + i.quantity);
      else if (i.kind === "PERSONALIZADO") pers.set(i.label, (pers.get(i.label) ?? 0) + i.quantity);
      else {
        const k = `${i.category === "ESPECIAL" ? "Especiais" : "Tradicionais"} de ${i.sizeCm} cm`;
        cook.set(k, (cook.get(k) ?? 0) + i.quantity);
        if (i.fruits) frutas.push({ numero: p.number, cliente: p.customerName, hora: horaCurta(p.pickupMin), descricao: `${nomeCookao(i)} — ${i.massa} com ${i.recheio}` });
      }
    }
  }
  const lista = (m: Map<string, number>) => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR")).map(([sabor, quantidade]) => ({ sabor, quantidade }));
  return { mini: lista(mini), cookies65: lista(c65), cookoes: [...cook.entries()].sort().map(([descricao, quantidade]) => ({ descricao, quantidade })), comFrutas: frutas, personalizados: [...pers.entries()].sort().map(([descricao, quantidade]) => ({ descricao, quantidade })) };
}

export function textoResumoProducao(data: Date, r: ResumoProducao): string {
  const l: string[] = [`RESUMO DE PRODUÇÃO — ${brDe(data)}`];
  if (r.mini.length) { l.push("", "Mini Cookies de 10 g:", ...r.mini.map((x) => `- ${x.sabor}: ${x.quantidade} unidades`)); }
  if (r.cookies65.length) { l.push("", "Cookies de 65 g:", ...r.cookies65.map((x) => `- ${x.sabor}: ${x.quantidade} unidades`)); }
  if (r.cookoes.length) { l.push("", "Cookões:", ...r.cookoes.map((x) => `- ${x.descricao}: ${x.quantidade}`)); }
  if (r.personalizados.length) { l.push("", "Itens personalizados:", ...r.personalizados.map((x) => `- ${x.descricao}: ${x.quantidade}`)); }
  if (r.comFrutas.length) { l.push("", "Precisam de decoração com frutas:", ...r.comFrutas.map((x) => `- ${x.hora} — ${x.cliente}: ${x.descricao}`)); }
  if (l.length === 1) l.push("", "Nada para produzir neste dia.");
  return l.join("\n");
}


// ---------------------------------------------------------------- lista das encomendas do dia seguinte (abertura do caixa → Amanda e Aurelio)

/** Itens em linhas curtas e técnicas (sem valores). */
function itensTecnicos(items: ItemMsg[]): string[] {
  const out: string[] = [];
  for (const i of items.filter((x) => x.kind === "COOKAO")) {
    out.push(`${i.quantity} × Cookão ${i.category === "ESPECIAL" ? "especial" : "tradicional"} ${i.sizeCm} cm — massa ${i.massa}, recheio ${i.recheio}${i.fruits ? ", COM frutas" : ", sem frutas"}`);
  }
  for (const k of ["MINI", "COOKIE65"] as const) {
    const grupo = items.filter((x) => x.kind === k);
    if (!grupo.length) continue;
    const total = grupo.reduce((a, x) => a + x.quantity, 0);
    out.push(`${total} ${k === "MINI" ? "mini cookies de 10 g" : "cookies de 65 g"}: ${grupo.map((g) => `${g.quantity} ${g.flavor}`).join(", ")}`);
  }
  for (const i of items.filter((x) => x.kind === "PERSONALIZADO")) out.push(`${i.quantity} × ${i.label}`);
  return out;
}

/** Texto técnico enviado a quem acompanha as encomendas: tudo o que a produção precisa e quanto falta cobrar de cada uma. */
export function textoEncomendasDoDia(data: Date, pedidos: PedidoMsg[], p: { atendente: string; abertoEm?: Date | null }): string {
  const ordenados = [...pedidos].sort((a, b) => a.pickupMin - b.pickupMin || a.number - b.number);
  const dia = `${brDe(data)} (${DIAS_SEMANA[diaDaSemana(data)]})`;
  const l: string[] = [`ENCOMENDAS DO DIA ${dia}`, `Caixa aberto por: ${p.atendente}`, ""];
  if (ordenados.length === 0) {
    l.push("Nenhuma encomenda registrada para este dia.", "", "Agenda deste dia fechada: novas encomendas só pela Administração.");
    return l.join("\n");
  }
  const liberadas = ordenados.filter((x) => x.fin.entradaOk);
  const aguardando = ordenados.filter((x) => !x.fin.entradaOk);
  const aCobrar = ordenados.reduce((a, x) => a + x.fin.saldoCents, 0);
  l.push(`Total: ${ordenados.length} encomenda${ordenados.length > 1 ? "s" : ""} — ${liberadas.length} liberada${liberadas.length === 1 ? "" : "s"} para a produção, ${aguardando.length} aguardando entrada.`, "");
  ordenados.forEach((x, idx) => {
    l.push(`${idx + 1}) ${horaCurta(x.pickupMin)} — nº ${x.number} — ${x.customerName} — ${telefoneBonito(x.phone)}`);
    l.push(...itensTecnicos(x.items).map((t) => `   ${t}`));
    if (x.modality === "ENTREGA") l.push("   Modalidade: entrega autorizada pela Administração");
    if (x.notes?.trim()) l.push(`   Observações: ${x.notes.trim()}`);
    l.push(`   Total ${formatBRL(x.totalCents)} · Pago ${formatBRL(x.fin.confirmadoCents)} · FALTA COBRAR ${formatBRL(x.fin.saldoCents)}`);
    if (x.fin.entradaOk) l.push(x.fin.quitado ? "   Situação: PAGA — liberada para a produção." : "   Situação: ENTRADA CONFIRMADA — liberada para a produção (saldo na retirada).");
    else if (x.fin.temComprovanteEmConferencia) l.push(`   Situação: NÃO ENVIAR À PRODUÇÃO — comprovante em conferência; falta confirmar a entrada de ${formatBRL(x.fin.entradaFaltanteCents)}.`);
    else l.push(`   Situação: NÃO ENVIAR À PRODUÇÃO — falta a entrada de ${formatBRL(x.fin.entradaFaltanteCents)} (mínimo ${formatBRL(x.fin.entradaMinimaCents)}).`);
    if (x.atendente?.trim()) l.push(`   Atendente: ${x.atendente.trim()}`);
    l.push("");
  });
  l.push(`Falta cobrar no total: ${formatBRL(aCobrar)}.`, "Agenda deste dia fechada: novas encomendas e mudanças só pela Administração.");
  return l.join("\n");
}

// ---------------------------------------------------------------- mensagens ao cliente (podem ter emoji)

export function descricaoParaCliente(items: ItemMsg[]): { produto: string; tamanho: string; sabores: string; frutas: string | null } {
  const cook = items.filter((i) => i.kind === "COOKAO");
  const un = items.filter((i) => i.kind !== "COOKAO");
  const partes: string[] = [], tam: string[] = [], sab: string[] = [];
  let frutas: string | null = null;
  for (const i of cook) {
    partes.push(`Cookão ${i.category === "ESPECIAL" ? "especial" : "tradicional"}`);
    tam.push(`${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.sizeCm} cm`);
    sab.push(`massa ${i.massa}, recheio ${i.recheio}`);
    frutas = i.fruits ? "Sim" : frutas ?? "Não";
  }
  for (const k of ["MINI", "COOKIE65"] as const) {
    const g = un.filter((x) => x.kind === k);
    if (!g.length) continue;
    partes.push(k === "MINI" ? "Mini Cookies de 10 g" : "Cookies de 65 g");
    tam.push(`${g.reduce((a, x) => a + x.quantity, 0)} unidades`);
    sab.push(g.map((x) => `${x.quantity} ${x.flavor}`).join(", "));
  }
  for (const i of items.filter((x) => x.kind === "PERSONALIZADO")) { partes.push(i.label); tam.push(`${i.quantity} unidade${i.quantity > 1 ? "s" : ""}`); }
  return { produto: partes.join(" + "), tamanho: tam.join(" + "), sabores: sab.join("; ") || "—", frutas };
}

export function mensagemConfirmacao(p: PedidoMsg): string {
  const d = descricaoParaCliente(p.items);
  const l = [
    "🍪 ENCOMENDA CONFIRMADA — LA MIA DOLCE VITA",
    "",
    `Cliente: ${p.customerName}`,
    `Data da retirada: ${brDe(p.pickupDate)}`,
    `Horário: ${horaCurta(p.pickupMin)}`,
    `Produto: ${d.produto}`,
    `Tamanho/quantidade: ${d.tamanho}`,
    `Sabores: ${d.sabores}`,
  ];
  if (d.frutas) l.push(`Decoração com frutas: ${d.frutas}`);
  l.push(
    `Valor total: ${formatBRL(p.totalCents)}`,
    `Valor pago: ${formatBRL(p.fin.confirmadoCents)}`,
    `Valor restante: ${formatBRL(p.fin.saldoCents)}`,
    "",
    `🔑 Palavra-chave: ${p.keyword ?? "—"}`,
    "Apresente sua palavra-chave no momento da retirada.",
    "",
    "Obrigado pela preferência! 🤎"
  );
  return l.join("\n");
}

/** Mensagem enviada logo ao registrar: o que foi registrado + tudo o que ainda está pendente (horário ajustado, entrada, comprovante). */
export function mensagemRegistro(p: PedidoMsg): string {
  const d = descricaoParaCliente(p.items);
  const l = [`Olá, ${primeiroNome(p.customerName)}! 🍪 Sua encomenda na La Mia Dolce Vita foi registrada.`, "", `Retirada: ${brDe(p.pickupDate)} às ${horaCurta(p.pickupMin)}`, `Produto: ${d.produto}`, `Tamanho/quantidade: ${d.tamanho}`, `Sabores: ${d.sabores}`];
  if (d.frutas) l.push(`Decoração com frutas: ${d.frutas}`);
  l.push(`Valor total: ${formatBRL(p.totalCents)}`);
  const pend: string[] = [];
  if (p.horarioPedidoMin != null && p.horarioPedidoMin !== p.pickupMin) pend.push(`⏰ Ajustamos o horário de retirada para ${horaCurta(p.pickupMin)}, pois as retiradas acontecem de segunda a sábado, das 12h às 19h30. Tudo bem para você?`);
  if (p.fin.temComprovanteEmConferencia && !p.fin.entradaOk) pend.push("🧾 Recebemos seu comprovante e estamos conferindo o pagamento. Assim que cair, confirmamos a encomenda.");
  else if (!p.fin.entradaOk) pend.push(`💰 Para confirmar a data, precisamos da entrada de ${formatBRL(p.fin.entradaFaltanteCents || p.fin.entradaMinimaCents)} (50%) via Pix — ou, se preferir, o valor total de ${formatBRL(p.fin.saldoCents || p.totalCents)}. Fica a seu critério. Depois é só enviar o comprovante por aqui.`);
  else if (p.fin.saldoCents > 0) pend.push(`✅ Entrada recebida. O restante, de ${formatBRL(p.fin.saldoCents)}, é pago na retirada.`);
  else pend.push("✅ Pagamento recebido. Está tudo certo!");
  l.push("", ...pend);
  if (p.confirmada && p.keyword) l.push("", `🔑 Palavra-chave: ${p.keyword}`, "Apresente sua palavra-chave no momento da retirada.");
  l.push("", "Obrigado pela preferência! 🤎");
  return l.join("\n");
}

/** Aviso interno à produção sobre uma encomenda (sem valores). */
export function mensagemProducao(p: PedidoMsg): string {
  const l = [`NOVA ENCOMENDA nº ${p.number}`, `Retirada: ${brDe(p.pickupDate)} (${DIAS_SEMANA[diaDaSemana(p.pickupDate)]}) às ${horaCurta(p.pickupMin)}`, `Cliente: ${p.customerName}`, ...linhasDeProduto(p.items)];
  if (p.modality === "ENTREGA") l.push("Modalidade: entrega autorizada pela Administração");
  if (p.notes?.trim()) l.push(`Observações: ${p.notes.trim()}`);
  l.push(p.confirmada ? "Situação: confirmada." : "Situação: pré-reserva — entrada ainda não confirmada.");
  if (p.atendente?.trim()) l.push(`Atendente: ${p.atendente.trim()}`);
  return l.join("\n");
}

export type ModeloMensagem = { id: string; titulo: string; texto: (p: PedidoMsg) => string };

const primeiroNome = (n: string) => n.trim().split(/\s+/)[0] ?? n;
const quando = (p: PedidoMsg) => `${brDe(p.pickupDate)} às ${horaCurta(p.pickupMin)}`;

export const MODELOS_MENSAGEM: ModeloMensagem[] = [
  { id: "entrada", titulo: "Cobrar a entrada (50%) ou o valor total", texto: (p) => `Olá, ${primeiroNome(p.customerName)}! 🍪 Sua encomenda para ${quando(p)} está registrada. Para confirmarmos a data, precisamos da entrada de ${formatBRL(p.fin.entradaFaltanteCents || p.fin.entradaMinimaCents)} (50%) via Pix — ou, se preferir, você pode pagar o valor total de ${formatBRL(p.fin.saldoCents || p.totalCents)}. Fica a seu critério! É só enviar o comprovante por aqui assim que pagar. 🤎` },
  { id: "comprovante", titulo: "Solicitar comprovante", texto: (p) => `Olá, ${primeiroNome(p.customerName)}! Pode nos enviar o comprovante do pagamento da encomenda de ${quando(p)}? Assim conseguimos conferir e confirmar. Obrigada! 🍪` },
  { id: "divergencia", titulo: "Informar divergência no pagamento", texto: (p) => `Olá, ${primeiroNome(p.customerName)}! Conferimos o pagamento da sua encomenda e o valor não bateu com o esperado (entrada de ${formatBRL(p.fin.entradaMinimaCents)}). Pode nos ajudar a verificar? 🤎` },
  { id: "faltando", titulo: "Solicitar informações faltantes", texto: (p) => `Olá, ${primeiroNome(p.customerName)}! Para finalizar o cadastro da sua encomenda de ${quando(p)}, precisamos de mais algumas informações. Pode nos confirmar os dados que faltam? 🍪` },
  { id: "domingo", titulo: "Informar indisponibilidade aos domingos", texto: () => "Olá! Infelizmente não realizamos encomendas aos domingos. Podemos agendar para outro dia, de segunda a sábado? 🍪" },
  { id: "horario", titulo: "Informar horário de retirada", texto: () => "Olá! As retiradas de encomendas são realizadas de segunda-feira a sábado, das 12h às 19h30. Qual horário nesse período fica melhor para você? 🍪" },
  { id: "registro", titulo: "Avisar o cliente do registro (com pendências)", texto: (p) => mensagemRegistro(p) },
  { id: "producao", titulo: "Avisar a produção", texto: (p) => mensagemProducao(p) },
  { id: "pronta", titulo: "Avisar que a encomenda está pronta", texto: (p) => `Olá, ${primeiroNome(p.customerName)}! Sua encomenda está pronta para retirada. 🍪${p.fin.saldoCents > 0 ? ` Saldo a pagar na retirada: ${formatBRL(p.fin.saldoCents)}.` : ""} Lembre-se de apresentar sua palavra-chave. 🔑` },
  { id: "saldo", titulo: "Informar saldo restante", texto: (p) => `Olá, ${primeiroNome(p.customerName)}! O saldo restante da sua encomenda de ${quando(p)} é de ${formatBRL(p.fin.saldoCents)}. 🍪` },
  { id: "remarcacao", titulo: "Confirmar alteração de data", texto: (p) => `Olá, ${primeiroNome(p.customerName)}! Sua encomenda foi remarcada para ${quando(p)}. 🍪` },
  { id: "cancelamento", titulo: "Confirmar cancelamento", texto: (p) => `Olá, ${primeiroNome(p.customerName)}! Confirmamos o cancelamento da sua encomenda de ${quando(p)}. Qualquer dúvida, estamos à disposição. 🤎` },
];

export const linkWhatsapp = (telefone: string, texto?: string) => `https://wa.me/${telefone}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
