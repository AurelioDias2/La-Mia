import "./setup";
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();

/** Limpa todas as tabelas entre testes, respeitando as FKs. */
export async function resetDb() {
  await prisma.rosterDayOff.deleteMany();
  await prisma.rosterStaff.deleteMany();
  await prisma.rosterSector.deleteMany();
  await prisma.rosterSetting.deleteMany();
  await prisma.orderAgendaSend.deleteMany();
  await prisma.orderAgendaClosure.deleteMany();
  await prisma.orderDayRecipient.deleteMany();
  await prisma.orderPrint.deleteMany();
  await prisma.orderPrinterConfig.deleteMany();
  await prisma.orderEvent.deleteMany();
  await prisma.orderAuthorization.deleteMany();
  await prisma.orderContact.deleteMany();
  await prisma.orderPayment.deleteMany();
  await prisma.orderAttachment.deleteMany();
  await prisma.customOrderItem.deleteMany();
  await prisma.customOrder.deleteMany();
  await prisma.orderSchedule.deleteMany();
  await prisma.orderBlockedDate.deleteMany();
  await prisma.orderCombo.deleteMany();
  await prisma.orderComponent.deleteMany();
  await prisma.orderCookaoPrice.deleteMany();
  await prisma.orderUnitFlavor.deleteMany();
  await prisma.orderProduct.deleteMany();
  await prisma.orderWeekdayHours.deleteMany();
  await prisma.orderConfig.deleteMany();
  await prisma.stockDailyClosing.deleteMany();
  await prisma.stockTransfer.deleteMany(); // linhas caem junto (cascade)
  await prisma.stockQuote.deleteMany(); // itens e ofertas caem junto
  await prisma.stockInvoice.deleteMany();
  await prisma.stockInvoiceLink.deleteMany();
  await prisma.stockCorrection.deleteMany();
  await prisma.stockRequest.deleteMany();
  await prisma.stockDestination.deleteMany();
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
