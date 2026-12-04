import "./setup";
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();

/** Limpa todas as tabelas entre testes, respeitando as FKs. */
export async function resetDb() {
  await prisma.stockDailyClosing.deleteMany();
  await prisma.stockTransfer.deleteMany(); // linhas caem junto (cascade)
  await prisma.stockQuote.deleteMany(); // itens e ofertas caem junto
  await prisma.stockInvoice.deleteMany();
  await prisma.stockInvoiceLink.deleteMany();
  await prisma.stockCorrection.deleteMany();
  await prisma.stockLoss.deleteMany();
  await prisma.stockDraft.deleteMany();
  await prisma.stockNotificationRead.deleteMany();
  await prisma.stockSetting.deleteMany();
  await prisma.stockImport.deleteMany();
  await prisma.stockCount.deleteMany(); // linhas caem junto (cascade)
  await prisma.stockMovement.deleteMany();
  await prisma.stockReservation.deleteMany();
  await prisma.stockProductionOrder.deleteMany();
  await prisma.stockPurchaseOrder.deleteMany();
  await prisma.stockRecipe.deleteMany();
  await prisma.stockLot.deleteMany();
  await prisma.stockItem.deleteMany(); // códigos, fotos, embalagens, fornecedor-item caem junto
  await prisma.stockSupplier.deleteMany();
  await prisma.stockLocation.deleteMany();
  await prisma.deliveryChangeRequest.deleteMany();
  await prisma.complaint.deleteMany();
  await prisma.extraFee.deleteMany();
  await prisma.motoboyReturn.deleteMany();
  await prisma.wrongOrderProduct.deleteMany();
  await prisma.wrongOrderIncident.deleteMany();
  await prisma.deliveryOrder.deleteMany();
  await prisma.deliveryRoute.deleteMany();
  await prisma.cardMachineAssignment.deleteMany();
  await prisma.cardMachine.deleteMany();
  await prisma.motoboyPayment.deleteMany();
  await prisma.motoboyDayAdjustment.deleteMany();
  await prisma.motoboyClosing.deleteMany();
  await prisma.cashMovement.deleteMany();
  await prisma.motoboyPendency.deleteMany();
  await prisma.cashClosing.deleteMany();
  await prisma.deliveryShiftMotoboy.deleteMany();
  await prisma.deliveryShift.deleteMany();
  await prisma.evidence.deleteMany();
  await prisma.motoboy.deleteMany();
  await prisma.neighborhood.deleteMany(); // histórico de taxas cai junto (cascade)
  await prisma.auditLog.deleteMany();
  await prisma.leaveRequest.deleteMany();
  await prisma.leaveCreditTransaction.deleteMany();
  await prisma.blockedDate.deleteMany();
  await prisma.holiday.deleteMany();
  await prisma.employeeFunction.deleteMany();
  await prisma.employee.deleteMany();
  await prisma.user.deleteMany();
  await prisma.jobFunction.deleteMany();
  await prisma.settings.deleteMany();
}
