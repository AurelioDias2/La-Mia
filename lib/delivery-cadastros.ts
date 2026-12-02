import { Prisma, PrismaClient, PixKeyType, MotoboyModality } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { normalizarTexto } from "@/lib/bairros";

type Tx = PrismaClient | Prisma.TransactionClient;

export type DadosMotoboy = {
  fullName: string;
  nickname?: string | null;
  phone?: string | null;
  modality: MotoboyModality;
  notes?: string | null;
  pixKeyType?: PixKeyType | null;
  pixKey?: string | null;
  pixHolderName?: string | null;
};

const limpa = (v?: string | null) => (v?.trim() ? v.trim() : null);

export async function criarMotoboy(tx: Tx, userId: string, d: DadosMotoboy) {
  // Evita o mesmo motoboy cadastrado duas vezes (confunde o sistema): compara nome e apelido sem acento/maiúscula.
  const novo = normalizarTexto(d.nickname?.trim() || d.fullName);
  const novoCompleto = normalizarTexto(d.fullName);
  const existentes = await tx.motoboy.findMany({ select: { fullName: true, nickname: true, active: true } });
  const igual = existentes.find((m) => [m.fullName, m.nickname ?? ""].some((n) => n && [novo, novoCompleto].includes(normalizarTexto(n))));
  if (igual) {
    throw new RegraDeliveryError("MOTOBOY_DUPLICADO", `Já existe um motoboy chamado "${igual.nickname || igual.fullName}"${igual.active ? "" : " (inativo — a Administração pode reativar)"}. Escolha ele na lista.`);
  }
  const m = await tx.motoboy.create({
    data: {
      fullName: d.fullName.trim(),
      nickname: limpa(d.nickname),
      phone: limpa(d.phone),
      modality: d.modality,
      notes: limpa(d.notes),
      pixKeyType: d.pixKeyType ?? null,
      pixKey: limpa(d.pixKey),
      pixHolderName: limpa(d.pixHolderName),
      createdById: userId,
    },
  });
  await logAudit(tx, { actorId: userId, action: "MOTOBOY_CREATED", targetType: "Motoboy", targetId: m.id });
  return m;
}

/**
 * Edita o cadastro. Mudou chave Pix / tipo / titular de um motoboy que já
 * tinha chave? Fica marcado pra conferência da Administração antes de
 * qualquer pagamento (o valor antigo vai pro histórico de auditoria).
 */
export async function editarMotoboy(
  tx: Tx,
  userId: string,
  id: string,
  d: Partial<DadosMotoboy> & { active?: boolean }
) {
  const atual = await tx.motoboy.findUnique({ where: { id } });
  if (!atual) throw new RegraDeliveryError("MOTOBOY_NAO_ENCONTRADO", "Motoboy não encontrado.");

  const novoPixKey = d.pixKey !== undefined ? limpa(d.pixKey) : atual.pixKey;
  const novoPixTipo = d.pixKeyType !== undefined ? d.pixKeyType : atual.pixKeyType;
  const novoTitular = d.pixHolderName !== undefined ? limpa(d.pixHolderName) : atual.pixHolderName;
  const pixMudou =
    novoPixKey !== atual.pixKey || novoPixTipo !== atual.pixKeyType || novoTitular !== atual.pixHolderName;
  const tinhaPix = !!atual.pixKey;

  const atualizado = await tx.motoboy.update({
    where: { id },
    data: {
      fullName: d.fullName?.trim() ?? undefined,
      nickname: d.nickname !== undefined ? limpa(d.nickname) : undefined,
      phone: d.phone !== undefined ? limpa(d.phone) : undefined,
      modality: d.modality,
      notes: d.notes !== undefined ? limpa(d.notes) : undefined,
      active: d.active,
      pixKey: novoPixKey,
      pixKeyType: novoPixTipo,
      pixHolderName: novoTitular,
      pixPendingReview: pixMudou && tinhaPix ? true : undefined,
    },
  });

  await logAudit(tx, {
    actorId: userId,
    action: pixMudou ? "MOTOBOY_PIX_CHANGED" : "MOTOBOY_UPDATED",
    targetType: "Motoboy",
    targetId: id,
    metadata: pixMudou
      ? {
          antes: { pixKeyType: atual.pixKeyType, pixKey: atual.pixKey, pixHolderName: atual.pixHolderName },
          depois: { pixKeyType: novoPixTipo, pixKey: novoPixKey, pixHolderName: novoTitular },
        }
      : { active: d.active },
  });
  return atualizado;
}

export async function criarBairro(
  tx: Tx,
  userId: string,
  d: { name: string; aliases: string[]; internalFeeCents: number }
) {
  const b = await tx.neighborhood.create({
    data: {
      name: d.name.trim(),
      aliases: d.aliases.map((a) => a.trim()).filter(Boolean),
      internalFeeCents: d.internalFeeCents,
      updatedById: userId,
      history: { create: { feeCents: d.internalFeeCents, changedById: userId } },
    },
  });
  await logAudit(tx, {
    actorId: userId,
    action: "NEIGHBORHOOD_CREATED",
    targetType: "Neighborhood",
    targetId: b.id,
    metadata: { feeCents: d.internalFeeCents },
  });
  return b;
}

/** Só mexe no histórico quando a taxa mudou de verdade; entregas antigas nunca são recalculadas. */
export async function editarBairro(
  tx: Tx,
  userId: string,
  id: string,
  d: { name?: string; aliases?: string[]; internalFeeCents?: number; active?: boolean }
) {
  const atual = await tx.neighborhood.findUnique({ where: { id } });
  if (!atual) throw new RegraDeliveryError("BAIRRO_NAO_ENCONTRADO", "Bairro não encontrado.");

  const taxaMudou = d.internalFeeCents !== undefined && d.internalFeeCents !== atual.internalFeeCents;
  const b = await tx.neighborhood.update({
    where: { id },
    data: {
      name: d.name?.trim(),
      aliases: d.aliases ? d.aliases.map((a) => a.trim()).filter(Boolean) : undefined,
      internalFeeCents: d.internalFeeCents,
      active: d.active,
      updatedById: userId,
      ...(taxaMudou ? { history: { create: { feeCents: d.internalFeeCents!, changedById: userId } } } : {}),
    },
  });
  await logAudit(tx, {
    actorId: userId,
    action: taxaMudou ? "NEIGHBORHOOD_FEE_CHANGED" : "NEIGHBORHOOD_UPDATED",
    targetType: "Neighborhood",
    targetId: id,
    metadata: taxaMudou ? { antesCents: atual.internalFeeCents, depoisCents: d.internalFeeCents } : undefined,
  });
  return b;
}

/** O que o motoboy já tem lançado (qualquer coisa impede a exclusão: o histórico financeiro não se apaga). */
export async function movimentoDoMotoboy(tx: Tx, motoboyId: string) {
  const [entregas, rotas, erros, errosOutro, retornos, extras, fechamentos, pagamentos, maquininhas, caixa] = await Promise.all([
    tx.deliveryOrder.count({ where: { motoboyId } }),
    tx.deliveryRoute.count({ where: { motoboyId } }),
    tx.wrongOrderIncident.count({ where: { motoboyId } }),
    tx.wrongOrderIncident.count({ where: { OR: [{ originalMotoboyId: motoboyId }, { returnMotoboyId: motoboyId }] } }),
    tx.motoboyReturn.count({ where: { motoboyId } }),
    tx.extraFee.count({ where: { motoboyId } }),
    tx.motoboyClosing.count({ where: { motoboyId } }),
    tx.motoboyPayment.count({ where: { motoboyId } }),
    tx.cardMachineAssignment.count({ where: { motoboyId } }),
    tx.cashMovement.count({ where: { motoboyId } }),
  ]);
  const total = entregas + rotas + erros + errosOutro + retornos + extras + fechamentos + pagamentos + maquininhas + caixa;
  return { total, entregas, rotas, erros: erros + errosOutro, retornos, extras, fechamentos, pagamentos, maquininhas, caixa };
}

/**
 * Só a Administração: exclui um motoboy cadastrado em duplicidade que NÃO tem nada lançado
 * (nem entrega, rota, ocorrência, fechamento, pagamento, maquininha ou caixa). Só some das listas dos dias em que
 * foi incluído sem fazer nada. Quem tem histórico não é excluído: use "Inativar".
 */
export async function excluirMotoboySemMovimento(tx: Tx, p: { userId: string; motoboyId: string }) {
  const m = await tx.motoboy.findUnique({ where: { id: p.motoboyId } });
  if (!m) throw new RegraDeliveryError("NAO_ENCONTRADO", "Motoboy não encontrado.");
  const mov = await movimentoDoMotoboy(tx, m.id);
  if (mov.total > 0) {
    throw new RegraDeliveryError("MOTOBOY_COM_HISTORICO", `${m.nickname || m.fullName} já tem lançamentos (${mov.entregas} entrega(s), ${mov.fechamentos} fechamento(s)…) e não pode ser excluído. Use "Inativar" para tirar da lista.`);
  }
  const dias = await tx.deliveryShiftMotoboy.deleteMany({ where: { motoboyId: m.id } });
  await tx.motoboy.delete({ where: { id: m.id } });
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_DELETED", targetType: "Motoboy", targetId: m.id, metadata: { nome: m.fullName, apelido: m.nickname, diasRemovidos: dias.count } });
  return { nome: m.nickname || m.fullName };
}
