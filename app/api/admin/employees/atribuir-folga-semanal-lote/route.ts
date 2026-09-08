import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { logAudit } from "@/lib/audit";

type Body = {
  // Resultado de um planejamento (ex: tela "Sorteio Pronta Entrega"), já
  // decidido pela Direção — grava Employee.weeklyDayOff de cada um de uma
  // vez. Diferente de sortear-folga-semanal: aqui o dia de cada pessoa já
  // vem pronto (a distribuição em si roda só no navegador, sem tocar o
  // banco, até a Direção confirmar clicando em "Atribuir").
  assignments: { employeeId: string; weeklyDayOff: number }[];
  origem?: string;
};

export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return NextResponse.json({ error }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as Body;
  if (!body.assignments?.length) {
    return NextResponse.json({ error: "Nenhuma atribuição informada." }, { status: 400 });
  }
  for (const a of body.assignments) {
    if (a.weeklyDayOff < 0 || a.weeklyDayOff > 6) {
      return NextResponse.json({ error: "Dia da semana inválido." }, { status: 400 });
    }
  }

  const employees = await prisma.employee.findMany({
    where: { id: { in: body.assignments.map((a) => a.employeeId) } },
  });
  const nomes = new Map(employees.map((e) => [e.id, e.fullName]));

  let atribuidos = 0;
  const erros: { employeeId: string; nome: string; message: string }[] = [];

  for (const a of body.assignments) {
    try {
      await prisma.$transaction(async (tx) => {
        await tx.employee.update({ where: { id: a.employeeId }, data: { weeklyDayOff: a.weeklyDayOff } });
        await logAudit(tx, {
          actorId: session!.user.id,
          action: "EMPLOYEE_WEEKLY_DAY_OFF_CHANGED",
          targetType: "Employee",
          targetId: a.employeeId,
          metadata: { weeklyDayOff: a.weeklyDayOff, origem: body.origem ?? "planejamento" },
        });
      });
      atribuidos++;
    } catch (e) {
      erros.push({
        employeeId: a.employeeId,
        nome: nomes.get(a.employeeId) ?? a.employeeId,
        message: e instanceof Error ? e.message : "Erro desconhecido.",
      });
    }
  }

  return NextResponse.json({ atribuidos, erros });
}
