import { Prisma, PrismaClient } from "@prisma/client";
import { resolverMaquininhaDevolvida } from "@/lib/delivery-pendencias";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";

type Tx = PrismaClient | Prisma.TransactionClient;
const limpa = (v?: string | null) => (v?.trim() ? v.trim() : null);

export async function criarMaquininha(tx: Tx, userId: string, d: { label: string; operator?: string | null; serialNumber?: string | null; notes?: string | null }) {
  const m = await tx.cardMachine.create({
    data: { label: d.label.trim(), operator: limpa(d.operator), serialNumber: limpa(d.serialNumber), notes: limpa(d.notes), createdById: userId },
  });
  await logAudit(tx, { actorId: userId, action: "CARD_MACHINE_CREATED", targetType: "CardMachine", targetId: m.id });
  return m;
}

export async function editarMaquininha(tx: Tx, userId: string, id: string, d: { label?: string; operator?: string | null; serialNumber?: string | null; notes?: string | null; active?: boolean }) {
  const atual = await tx.cardMachine.findUnique({ where: { id } });
  if (!atual) throw new RegraDeliveryError("NAO_ENCONTRADO", "Maquininha não encontrada.");
  if (d.active === false) {
    const emUso = await tx.cardMachineAssignment.findFirst({ where: { machineId: id, returnedAt: null } });
    if (emUso) throw new RegraDeliveryError("MAQUININHA_EM_USO", "Essa maquininha está com um motoboy. Registre a devolução antes de inativar.");
  }
  const m = await tx.cardMachine.update({
    where: { id },
    data: {
      label: d.label?.trim(), operator: d.operator !== undefined ? limpa(d.operator) : undefined,
      serialNumber: d.serialNumber !== undefined ? limpa(d.serialNumber) : undefined,
      notes: d.notes !== undefined ? limpa(d.notes) : undefined, active: d.active,
    },
  });
  await logAudit(tx, { actorId: userId, action: "CARD_MACHINE_UPDATED", targetType: "CardMachine", targetId: id, metadata: { active: d.active } });
  return m;
}

/** Entrega a maquininha a um motoboy que está no expediente. Se já estiver com outro, o erro manda registrar transferência/devolução. */
export async function entregarMaquininha(tx: Tx, p: { userId: string; machineId: string; motoboyId: string; shiftId: string }) {
  const machine = await tx.cardMachine.findUnique({ where: { id: p.machineId } });
  if (!machine || !machine.active) throw new RegraDeliveryError("MAQUININHA_INVALIDA", "Maquininha inativa ou inexistente.");

  const shift = await tx.deliveryShift.findUnique({ where: { id: p.shiftId } });
  if (!shift || shift.status !== "ABERTO") throw new RegraDeliveryError("EXPEDIENTE_FECHADO", "Não há expediente aberto.");

  const noExpediente = await tx.deliveryShiftMotoboy.findUnique({ where: { shiftId_motoboyId: { shiftId: p.shiftId, motoboyId: p.motoboyId } } });
  if (!noExpediente) throw new RegraDeliveryError("MOTOBOY_FORA_DO_EXPEDIENTE", "Esse motoboy não está no expediente de hoje. Acrescente primeiro no Painel.");

  const comAlguem = await tx.cardMachineAssignment.findFirst({ where: { machineId: p.machineId, returnedAt: null }, include: { motoboy: true } });
  if (comAlguem) {
    throw new RegraDeliveryError("MAQUININHA_EM_USO", `Essa maquininha está com ${comAlguem.motoboy.nickname || comAlguem.motoboy.fullName}. Registre a devolução ou a transferência.`);
  }

  const a = await tx.cardMachineAssignment.create({
    data: { machineId: p.machineId, motoboyId: p.motoboyId, shiftId: p.shiftId, handedOutById: p.userId },
  });
  await logAudit(tx, { actorId: p.userId, action: "CARD_MACHINE_HANDED_OUT", targetType: "CardMachine", targetId: p.machineId, metadata: { motoboyId: p.motoboyId, shiftId: p.shiftId } });
  return a;
}

export async function devolverMaquininha(tx: Tx, p: { userId: string; machineId: string }) {
  const a = await tx.cardMachineAssignment.findFirst({ where: { machineId: p.machineId, returnedAt: null } });
  if (!a) throw new RegraDeliveryError("MAQUININHA_LIVRE", "Essa maquininha não está com ninguém.");
  const up = await tx.cardMachineAssignment.update({ where: { id: a.id }, data: { returnedAt: new Date(), returnedById: p.userId } });
  await resolverMaquininhaDevolvida(tx, { userId: p.userId, assignmentId: a.id });
  await logAudit(tx, { actorId: p.userId, action: "CARD_MACHINE_RETURNED", targetType: "CardMachine", targetId: p.machineId, metadata: { motoboyId: a.motoboyId } });
  return up;
}

/** Devolve pro motoboy atual e entrega ao novo, na mesma operação (o relatório de vendas não fica com dois donos ao mesmo tempo). */
export async function transferirMaquininha(tx: Tx, p: { userId: string; machineId: string; motoboyId: string; shiftId: string }) {
  const atual = await tx.cardMachineAssignment.findFirst({ where: { machineId: p.machineId, returnedAt: null } });
  if (!atual) throw new RegraDeliveryError("MAQUININHA_LIVRE", "Essa maquininha não está com ninguém — use Entregar.");
  if (atual.motoboyId === p.motoboyId) throw new RegraDeliveryError("MESMO_MOTOBOY", "A maquininha já está com esse motoboy.");
  await devolverMaquininha(tx, { userId: p.userId, machineId: p.machineId });
  return entregarMaquininha(tx, p);
}
