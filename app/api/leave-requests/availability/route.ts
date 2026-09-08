import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireEmployee } from "@/lib/session";
import { verificarDisponibilidade } from "@/lib/availability";

// GET /api/leave-requests/availability?type=DOMINGO_MES&month=2026-08
// Retorna o status de cada dia do mês para a função principal do funcionário
// logado, para alimentar o calendário visual (seção 46). O backend decide
// (seção 40) — isto é só para pintar o calendário; o SOLICITAR real roda a
// verificação de novo, dentro de uma transação.
export async function GET(req: Request) {
  const { session, error } = await requireEmployee();
  if (error) return NextResponse.json({ error }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") as "DOMINGO_MES" | "COMPENSATORIA" | "EXTRA" | null;
  const month = searchParams.get("month"); // "YYYY-MM"
  if (!type || !month) {
    return NextResponse.json({ error: "Parâmetros 'type' e 'month' são obrigatórios." }, { status: 400 });
  }

  const employeeId = session!.user.employeeId!;
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: { functions: { where: { role: "PRINCIPAL" } } },
  });
  const jobFunctionId = employee?.functions[0]?.jobFunctionId;
  if (!jobFunctionId) {
    return NextResponse.json({ error: "Funcionário sem função principal." }, { status: 400 });
  }

  // Quem já folga toda semana no domingo pede "DOMINGO_MES" igual todo
  // mundo — a tela não muda — mas o backend troca sozinho pro tipo
  // substituto, que oferece dias de semana no lugar de domingos.
  const effectiveType =
    type === "DOMINGO_MES" && employee?.weeklyDayOff === 0 ? "DOMINGO_MES_SUBSTITUTO" : type;

  const [year, m] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();

  // Quantas pessoas da mesma função já ocupam cada dia — pra quem tá
  // escolhendo ver que outra pessoa já folgou naquele dia, mesmo quando
  // ainda há vaga (limite configurável por função, seção 49).
  const jobFunction = await prisma.jobFunction.findUnique({ where: { id: jobFunctionId } });
  const settings = await prisma.settings.findUnique({ where: { id: 1 } });
  const holdsSlot = settings?.pendingRequestHoldsSlot ?? true;
  const concurrentStatuses = holdsSlot ? (["PENDENTE", "APROVADA"] as const) : (["APROVADA"] as const);
  // Domingo do mês (e o substituto) não têm limite de vagas (a Direção
  // decide na aprovação), então não faz sentido mostrar "de N vagas".
  const limite =
    effectiveType === "DOMINGO_MES" || effectiveType === "DOMINGO_MES_SUBSTITUTO"
      ? null
      : (jobFunction?.dailyLeaveLimit ?? 1);

  const days = [];
  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(Date.UTC(year, m - 1, day));
    // DOMINGO_MES só mostra domingos; o substituto só mostra terça a sexta
    // (domingo já é a folga semanal normal dessa pessoa; segunda e sábado
    // não estão disponíveis pra esse tipo de folga).
    if (effectiveType === "DOMINGO_MES" && date.getUTCDay() !== 0) continue;
    if (effectiveType === "DOMINGO_MES_SUBSTITUTO" && [0, 1, 6].includes(date.getUTCDay())) continue;

    const result = await verificarDisponibilidade(prisma, {
      employeeId,
      jobFunctionId,
      date,
      type: effectiveType,
    });
    const ocupadas = await prisma.leaveRequest.count({
      where: { jobFunctionId, date, status: { in: [...concurrentStatuses] } },
    });
    days.push({ date: date.toISOString().slice(0, 10), ...result, ocupadas, limite });
  }

  return NextResponse.json({ days, effectiveType });
}
