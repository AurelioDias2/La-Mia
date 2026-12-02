"use client";

import { avisar, confirmarAcao, pedirTexto } from "@/lib/dialogo";

type Shift = { id: string; status: "ABERTO" | "PENDENTE" | "FECHADO" };

async function msg(res: Response, padrao: string) {
  return (await res.json().catch(() => null))?.message ?? padrao;
}

/**
 * Administração: reabrir o dia encerrado ou APAGAR o dia (teste) e começar do zero.
 * Quem só registra: pode pedir à Administração pra reabrir.
 */
export function GerenciarDia({ shift, nivel, onChange }: { shift: Shift; nivel: string | null; onChange: () => void }) {
  async function reabrir() {
    const motivo = await pedirTexto("O dia e o caixa voltam a aceitar lançamentos. O fechamento antigo continua guardado no histórico.", { titulo: "Reabrir esse dia", botao: "Reabrir" });
    if (!motivo) return;
    const res = await fetch("/api/delivery/expediente/reabrir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shiftId: shift.id, reason: motivo }) });
    if (!res.ok) await avisar(await msg(res, "Não foi possível reabrir."), "Não deu certo");
    onChange();
  }

  async function apagar() {
    const previa = await fetch(`/api/delivery/expediente/apagar?shiftId=${shift.id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const lista = previa
      ? `Vai apagar o dia ${String(previa.data).split("-").reverse().join("/")}:\n• ${previa.entregas} entrega(s)\n• ${previa.pedidosErrados} pedido(s) errado(s)\n• ${previa.movimentosCaixa} lançamento(s) de caixa\n• ${previa.fechamentosCaixa} fechamento(s) de caixa\n• ${previa.fechamentosMotoboy} fechamento(s) de motoboy\n\n`
      : "";
    const ok = await confirmarAcao(`${lista}Isso APAGA DE VERDADE o dia e tudo que foi lançado nele (com as fotos), pra você abrir o dia do zero. Os motoboys e os bairros continuam cadastrados. Não dá pra desfazer. Use só pra limpar teste.`, { titulo: "Apagar esse dia?", botao: "Continuar", perigo: true });
    if (!ok) return;
    const c = await pedirTexto("Para confirmar, digite a palavra APAGAR.", { titulo: "Última confirmação", botao: "Apagar o dia", perigo: true });
    if (!c) return;
    const res = await fetch("/api/delivery/expediente/apagar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shiftId: shift.id, confirmacao: c }) });
    const d = await res.json().catch(() => null);
    if (!res.ok) await avisar(d?.message ?? "Não foi possível apagar.", "Não deu certo");
    else await avisar(`Dia apagado (${d.entregas} entregas, ${d.movimentosCaixa} lançamentos de caixa, ${d.fotos} fotos). Agora é só tocar em “Abrir expediente” e começar o dia de verdade.`, "Pronto");
    onChange();
  }

  async function pedirReabertura() {
    const motivo = await pedirTexto("Explique por que o dia precisa ser reaberto. A Administração vai ver e responder em “Solicitações”.", { titulo: "Pedir para reabrir o dia", botao: "Enviar pedido" });
    if (!motivo) return;
    const res = await fetch("/api/delivery/solicitacoes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "OUTRO", message: motivo, summary: "Pedido para reabrir o dia de hoje" }) });
    await avisar(res.ok ? "Pedido enviado para a Administração." : await msg(res, "Não foi possível enviar."), res.ok ? "Enviado" : "Não deu certo");
  }

  if (nivel === "ADMIN") {
    return (
      <div className="card space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Gerenciar o dia (só Administração)</p>
        <p className="text-sm text-carvao-700">
          {shift.status === "ABERTO" ? "O dia está aberto." : shift.status === "FECHADO" ? "O dia está ENCERRADO." : "O dia está encerrado com pendências."}{" "}
          Se foi só teste e agora vai começar o dia de verdade, apague e abra de novo.
        </p>
        <div className="grid gap-2">
          {shift.status !== "ABERTO" && <button onClick={reabrir} className="btn-secondary text-sm">Reabrir esse dia (continuar de onde parou)</button>}
          <button onClick={apagar} className="rounded-card border border-vinho-500 px-4 py-2 text-sm font-semibold text-vinho-500">Apagar esse dia e começar do zero</button>
        </div>
      </div>
    );
  }
  if (shift.status !== "ABERTO") {
    return (
      <div className="card space-y-2">
        <p className="text-sm text-carvao-700">O dia está encerrado e não aceita mais lançamentos. Só a Administração reabre.</p>
        <button onClick={pedirReabertura} className="btn-secondary w-full text-sm">Pedir à Administração para reabrir</button>
      </div>
    );
  }
  return null;
}
