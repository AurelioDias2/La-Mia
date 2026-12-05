import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { COMBOS_PADRAO, COMPONENTES_PADRAO, COOKIE65_PADRAO, MINI_PADRAO, PRECOS_COOKAO_PADRAO } from "@/lib/enc-cardapio-padrao";
import type { Catalogo } from "@/lib/enc-preco";
import { HORARIOS_PADRAO, type ConfigRegras } from "@/lib/enc-regras";
import { isoDe } from "@/lib/enc-tempo";

type Tx = PrismaClient | Prisma.TransactionClient;

export class RegraEncomendaError extends RegraDeliveryError {}

/** Cria o cardápio oficial (e a configuração) na primeira vez. Idempotente: não mexe no que a Administração já editou. */
export async function garantirCardapio(tx: Tx) {
  if ((await tx.orderProduct.count()) > 0 && (await tx.orderConfig.count()) > 0) return;
  await tx.orderConfig.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  for (let i = 0; i < 7; i++) {
    const h = HORARIOS_PADRAO[i];
    await tx.orderWeekdayHours.upsert({ where: { weekday: i }, update: {}, create: { weekday: i, enabled: h.enabled, openMin: h.openMin, closeMin: h.closeMin } });
  }
  const cookao = await tx.orderProduct.upsert({
    where: { slug: "cookao" }, update: {},
    create: { slug: "cookao", name: "Cookão", kind: "COOKAO", description: "Cookão gigante de 20 cm ou 25 cm. Massa e recheio à escolha; a categoria é a do componente mais caro.", sortOrder: 1 },
  });
  void cookao;
  await tx.orderProduct.upsert({ where: { slug: MINI_PADRAO.slug }, update: {}, create: { slug: MINI_PADRAO.slug, name: MINI_PADRAO.name, kind: "MINI", minUnits: 30, minPerFlavor: 10, sortOrder: 2, description: "Pedido mínimo de 30 unidades e 10 por sabor." } });
  await tx.orderProduct.upsert({ where: { slug: COOKIE65_PADRAO.slug }, update: {}, create: { slug: COOKIE65_PADRAO.slug, name: COOKIE65_PADRAO.name, kind: "COOKIE65", minUnits: 30, minPerFlavor: 10, sortOrder: 3, description: "Pedido mínimo de 30 unidades e 10 por sabor." } });
  const mini = await tx.orderProduct.findUniqueOrThrow({ where: { slug: MINI_PADRAO.slug } });
  const c65 = await tx.orderProduct.findUniqueOrThrow({ where: { slug: COOKIE65_PADRAO.slug } });
  let ord = 0;
  for (const [name, unitPriceCents] of MINI_PADRAO.sabores) await tx.orderUnitFlavor.upsert({ where: { productId_name: { productId: mini.id, name } }, update: {}, create: { productId: mini.id, name, unitPriceCents, sortOrder: ord++ } });
  ord = 0;
  for (const [name, unitPriceCents] of COOKIE65_PADRAO.sabores) await tx.orderUnitFlavor.upsert({ where: { productId_name: { productId: c65.id, name } }, update: {}, create: { productId: c65.id, name, unitPriceCents, sortOrder: ord++ } });
  ord = 0;
  for (const c of COMPONENTES_PADRAO) await tx.orderComponent.upsert({ where: { role_name: { role: c.role, name: c.name } }, update: {}, create: { ...c, sortOrder: ord++ } });
  for (const p of PRECOS_COOKAO_PADRAO) await tx.orderCookaoPrice.upsert({ where: { category_sizeCm: { category: p.category, sizeCm: p.sizeCm } }, update: {}, create: { ...p } });
  const comps = await tx.orderComponent.findMany();
  ord = 0;
  for (const [name, massa, recheio] of COMBOS_PADRAO) {
    const m = comps.find((c) => c.role === "MASSA" && c.name === massa)!;
    const r = comps.find((c) => c.role === "RECHEIO" && c.name === recheio)!;
    await tx.orderCombo.upsert({ where: { name }, update: {}, create: { name, massaId: m.id, recheioId: r.id, sortOrder: ord++ } });
  }
}

export async function configDeRegras(tx: Tx): Promise<ConfigRegras> {
  await garantirCardapio(tx);
  const [cfg, horas, bloq] = await Promise.all([
    tx.orderConfig.findUniqueOrThrow({ where: { id: 1 } }),
    tx.orderWeekdayHours.findMany({ orderBy: { weekday: "asc" } }),
    tx.orderBlockedDate.findMany(),
  ]);
  const horarios = HORARIOS_PADRAO.map((p, i) => {
    const h = horas.find((x) => x.weekday === i);
    return h ? { enabled: h.enabled, openMin: h.openMin, closeMin: h.closeMin } : p;
  });
  return {
    depositPercent: cfg.depositPercent, fruitAddonCents: cfg.fruitAddonCents, minLeadDays: cfg.minLeadDays, maxLeadDays: cfg.maxLeadDays,
    slotStepMin: cfg.slotStepMin, preBookingHours: cfg.preBookingHours, horarios,
    bloqueadas: Object.fromEntries(bloq.map((b) => [isoDe(b.date), b.reason])),
  };
}

/** Cardápio para cálculo (só o que está ativo). */
export async function carregarCatalogo(tx: Tx): Promise<Catalogo> {
  await garantirCardapio(tx);
  const [cfg, comps, combos, precos, sabores] = await Promise.all([
    tx.orderConfig.findUniqueOrThrow({ where: { id: 1 } }),
    tx.orderComponent.findMany({ where: { active: true }, orderBy: [{ role: "asc" }, { sortOrder: "asc" }] }),
    tx.orderCombo.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    tx.orderCookaoPrice.findMany({ where: { active: true } }),
    tx.orderUnitFlavor.findMany({ where: { active: true, product: { active: true } }, include: { product: true }, orderBy: [{ productId: "asc" }, { sortOrder: "asc" }] }),
  ]);
  const cookaoAtivo = await tx.orderProduct.findUnique({ where: { slug: "cookao" } });
  const ativos = new Set(comps.map((c) => c.id));
  return {
    fruitAddonCents: cfg.fruitAddonCents,
    componentes: cookaoAtivo?.active === false ? [] : comps.map((c) => ({ id: c.id, role: c.role, name: c.name, category: c.category })),
    combos: cookaoAtivo?.active === false ? [] : combos.filter((c) => ativos.has(c.massaId) && ativos.has(c.recheioId)).map((c) => ({ id: c.id, name: c.name, massaId: c.massaId, recheioId: c.recheioId })),
    precosCookao: cookaoAtivo?.active === false ? [] : precos.map((p) => ({ category: p.category, sizeCm: p.sizeCm, priceCents: p.priceCents, weightLabel: p.weightLabel, slicesLabel: p.slicesLabel })),
    saboresUnit: sabores.map((s) => ({ id: s.id, kind: s.product.kind as "MINI" | "COOKIE65", productName: s.product.name, name: s.name, unitPriceCents: s.unitPriceCents, minUnits: s.product.minUnits ?? 30, minPerFlavor: s.product.minPerFlavor ?? 10 })),
  };
}

/** Cardápio completo (inclusive o desativado) para a tela de administração. */
export async function cardapioParaAdmin(tx: Tx) {
  await garantirCardapio(tx);
  const [produtos, componentes, combos, precos, cfg, horas, bloqueadas] = await Promise.all([
    tx.orderProduct.findMany({ orderBy: { sortOrder: "asc" }, include: { unitFlavors: { orderBy: { sortOrder: "asc" } } } }),
    tx.orderComponent.findMany({ orderBy: [{ role: "asc" }, { sortOrder: "asc" }] }),
    tx.orderCombo.findMany({ orderBy: { sortOrder: "asc" } }),
    tx.orderCookaoPrice.findMany({ orderBy: [{ category: "asc" }, { sizeCm: "asc" }] }),
    tx.orderConfig.findUniqueOrThrow({ where: { id: 1 } }),
    tx.orderWeekdayHours.findMany({ orderBy: { weekday: "asc" } }),
    tx.orderBlockedDate.findMany({ orderBy: { date: "asc" } }),
  ]);
  return { produtos, componentes, combos, precos, config: cfg, horarios: horas, bloqueadas: bloqueadas.map((b) => ({ id: b.id, data: isoDe(b.date), motivo: b.reason })) };
}

// ---------------------------------------------------------------- edição pela Administração (tudo registrado na auditoria)

export type AcaoAdminCatalogo =
  | { acao: "config"; depositPercent?: number; fruitAddonCents?: number; minLeadDays?: number; maxLeadDays?: number; slotStepMin?: number; preBookingHours?: number }
  | { acao: "horario"; weekday: number; enabled: boolean; openMin: number; closeMin: number }
  | { acao: "bloquear-data"; dataIso: string; motivo: string }
  | { acao: "desbloquear-data"; id: string }
  | { acao: "produto-ativo"; id: string; active: boolean }
  | { acao: "produto-minimos"; id: string; minUnits: number; minPerFlavor: number }
  | { acao: "sabor-salvar"; id?: string; productId: string; name: string; unitPriceCents: number; active: boolean }
  | { acao: "componente-salvar"; id?: string; role: "MASSA" | "RECHEIO"; name: string; category: "TRADICIONAL" | "ESPECIAL"; active: boolean }
  | { acao: "combo-salvar"; id?: string; name: string; massaId: string; recheioId: string; active: boolean }
  | { acao: "preco-cookao"; id: string; priceCents: number; active: boolean };

const inteiroEm = (n: unknown, min: number, max: number, nome: string) => {
  if (!Number.isInteger(n) || (n as number) < min || (n as number) > max) throw new RegraEncomendaError("VALOR_INVALIDO", `${nome} inválido.`);
  return n as number;
};

export async function editarCatalogo(tx: Tx, adminId: string, a: AcaoAdminCatalogo) {
  await garantirCardapio(tx);
  const nomeOk = (n: string) => { const t = n.trim(); if (t.length < 2 || t.length > 80) throw new RegraEncomendaError("NOME_INVALIDO", "Nome inválido."); return t; };
  switch (a.acao) {
    case "config": {
      const data: Prisma.OrderConfigUpdateInput = {};
      if (a.depositPercent !== undefined) data.depositPercent = inteiroEm(a.depositPercent, 1, 100, "Entrada (%)");
      if (a.fruitAddonCents !== undefined) data.fruitAddonCents = inteiroEm(a.fruitAddonCents, 0, 100000, "Adicional de frutas");
      if (a.minLeadDays !== undefined) data.minLeadDays = inteiroEm(a.minLeadDays, 0, 365, "Antecedência mínima");
      if (a.maxLeadDays !== undefined) data.maxLeadDays = inteiroEm(a.maxLeadDays, 1, 1000, "Antecedência máxima");
      if (a.slotStepMin !== undefined) data.slotStepMin = inteiroEm(a.slotStepMin, 5, 240, "Intervalo dos horários");
      if (a.preBookingHours !== undefined) data.preBookingHours = inteiroEm(a.preBookingHours, 1, 24 * 30, "Prazo da pré-reserva");
      await tx.orderConfig.update({ where: { id: 1 }, data });
      break;
    }
    case "horario": {
      const weekday = inteiroEm(a.weekday, 0, 6, "Dia da semana");
      const openMin = inteiroEm(a.openMin, 0, 1439, "Abertura");
      const closeMin = inteiroEm(a.closeMin, 0, 1439, "Fechamento");
      if (a.enabled && closeMin < openMin) throw new RegraEncomendaError("HORARIO_INVALIDO", "O horário final não pode ser antes do inicial.");
      await tx.orderWeekdayHours.upsert({ where: { weekday }, update: { enabled: a.enabled, openMin, closeMin }, create: { weekday, enabled: a.enabled, openMin, closeMin } });
      break;
    }
    case "bloquear-data": {
      const d = new Date(`${a.dataIso}T00:00:00.000Z`);
      if (Number.isNaN(d.getTime())) throw new RegraEncomendaError("DATA_INVALIDA", "Data inválida.");
      if (a.motivo.trim().length < 3) throw new RegraEncomendaError("MOTIVO", "Informe o motivo do bloqueio.");
      await tx.orderBlockedDate.upsert({ where: { date: d }, update: { reason: a.motivo.trim() }, create: { date: d, reason: a.motivo.trim(), createdById: adminId } });
      break;
    }
    case "desbloquear-data": await tx.orderBlockedDate.delete({ where: { id: a.id } }); break;
    case "produto-ativo": await tx.orderProduct.update({ where: { id: a.id }, data: { active: a.active } }); break;
    case "produto-minimos": await tx.orderProduct.update({ where: { id: a.id }, data: { minUnits: inteiroEm(a.minUnits, 1, 10000, "Mínimo do pedido"), minPerFlavor: inteiroEm(a.minPerFlavor, 1, 10000, "Mínimo por sabor") } }); break;
    case "sabor-salvar": {
      const data = { name: nomeOk(a.name), unitPriceCents: inteiroEm(a.unitPriceCents, 1, 1000000, "Preço"), active: a.active };
      if (a.id) await tx.orderUnitFlavor.update({ where: { id: a.id }, data });
      else await tx.orderUnitFlavor.create({ data: { ...data, productId: a.productId } });
      break;
    }
    case "componente-salvar": {
      const data = { role: a.role, name: nomeOk(a.name), category: a.category, active: a.active };
      if (a.id) await tx.orderComponent.update({ where: { id: a.id }, data });
      else await tx.orderComponent.create({ data });
      break;
    }
    case "combo-salvar": {
      const data = { name: nomeOk(a.name), massaId: a.massaId, recheioId: a.recheioId, active: a.active };
      if (a.id) await tx.orderCombo.update({ where: { id: a.id }, data });
      else await tx.orderCombo.create({ data });
      break;
    }
    case "preco-cookao": await tx.orderCookaoPrice.update({ where: { id: a.id }, data: { priceCents: inteiroEm(a.priceCents, 1, 10000000, "Preço"), active: a.active } }); break;
  }
  await logAudit(tx, { actorId: adminId, action: "ENCOMENDAS_CARDAPIO_EDITADO", targetType: "OrderCatalog", targetId: "cardapio", metadata: a as unknown as Record<string, unknown> });
}
