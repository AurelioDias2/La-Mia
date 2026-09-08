import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { logAudit } from "@/lib/audit";

type Body = { sector: string };

// POST /api/admin/employees/limpar-folga-semanal
// Body: { sector }
// Zera (volta pra "Nenhuma") a folga semanal individual de todo mundo ativo
// desse setor. Pensado pra corrigir setor que ainda está no modelo de
// fechamento compartilhado (ex: Pronta Entrega fechando toda segunda) mas
// acabou recebendo dia individual por engano (ex: sorteio rodado sem
// querer) — nesse modelo ninguém deveria ter Employee.weeklyDayOff próprio,
// só a folga da loja inteira.
export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return NextResponse.json({ error }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as Body;
  if (!body.sector) {
    return NextResponse.json({ error: "Informe o setor." }, { status: 400 });
  }

  const employees = await prisma.employee.findMany({
    where: { status: "ATIVO", weeklyDayOff: { not: null } },
    include: { functions: { where: { role: "PRINCIPAL" }, include: { jobFunction: true } } },
  });
  const doSetor = employees.filter((e) => e.functions[0]?.jobFunction.sector === body.sector);

  let limpos = 0;
  const erros: { employeeId: string; nome: string; message: string }[] = [];

  for (const emp of doSetor) {
    try {
      await prisma.$transaction(async (tx) => {
        await tx.employee.update({ where: { id: emp.id }, data: { weeklyDayOff: null } });
        await logAudit(tx, {
          actorId: session!.user.id,
          action: "EMPLOYEE_WEEKLY_DAY_OFF_CHANGED",
          targetType: "Employee",
          targetId: emp.id,
          metadata: { weeklyDayOff: null, motivo: "Limpeza em massa — setor no modelo de fechamento compartilhado", sector: body.sector },
        });
      });
      limpos++;
    } catch (e) {
      erros.push({
        employeeId: emp.id,
        nome: emp.fullName,
        message: e instanceof Error ? e.message : "Erro desconhecido.",
      });
    }
  }

  return NextResponse.json({ limpos, erros, totalComFolga: doSetor.length });
}
