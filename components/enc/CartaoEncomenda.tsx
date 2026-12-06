"use client";

import { SeloImpressao, type ResumoImp } from "@/components/enc/Impressao";
import { R$, ROTULO_ATENDIMENTO, ROTULO_FINAL, ROTULO_PAGAMENTO, ROTULO_PRODUCAO, Selo, brData, cx, hora, telBonito } from "@/components/enc/ui";

export type Linha = {
  id: string; number: number; customerName: string | null; phone: string | null; pickupDate: string | null; pickupMin: number | null; modality: string;
  serviceStatus: string; productionStatus: string; fulfillmentStatus: string; totalCents: number; keyword: string | null; notes: string | null;
  attendant: { nome: string } | null; attendantNote: string | null; attendantName?: string | null; historical: boolean;
  items: { label: string; quantity: number; kind: string; flavor: string | null; fruits: boolean }[];
  fin: { situacao: string; confirmadoCents: number; saldoCents: number; quitado: boolean; temComprovanteEmConferencia: boolean; entradaFaltanteCents: number };
  violacoes: { regra: string }[]; faltando: string[]; impressao?: ResumoImp;
};

export function resumoProdutos(i: Linha["items"]) {
  const cook = i.filter((x) => x.kind === "COOKAO");
  const un = (k: string) => i.filter((x) => x.kind === k);
  const partes = [...cook.map((c) => c.label.replace(/ — .*$/, "")), ...(un("MINI").length ? [`${un("MINI").reduce((a, x) => a + x.quantity, 0)} mini cookies`] : []), ...(un("COOKIE65").length ? [`${un("COOKIE65").reduce((a, x) => a + x.quantity, 0)} cookies 65 g`] : []), ...un("PERSONALIZADO").map((x) => `${x.quantity} × ${x.label}`)];
  return partes.join(" + ") || "Sem produtos";
}
export function resumoSabores(i: Linha["items"]) {
  return i.map((x) => (x.kind === "COOKAO" ? x.label.replace(/^.*? — /, "") : x.kind === "PERSONALIZADO" ? x.label : `${x.quantity} ${x.flavor}`)).join(" · ");
}

export function CartaoEncomenda({ e, onAbrir, mostrarData }: { e: Linha; onAbrir: () => void; mostrarData?: boolean }) {
  const [rotAt, tomAt] = ROTULO_ATENDIMENTO[e.serviceStatus] ?? [e.serviceStatus, "cinza"];
  const [rotPg, tomPg] = ROTULO_PAGAMENTO[e.fin.situacao] ?? [e.fin.situacao, "cinza"];
  return (
    <button type="button" onClick={onAbrir} className={cx("w-full rounded-xl border bg-white p-3 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition hover:border-[#651D35]/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#651D35]/40", e.violacoes.length || e.faltando.length ? "border-amber-300" : "border-[#E5E7EB]")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm"><b className="text-base">{mostrarData && e.pickupDate ? `${brData(e.pickupDate).slice(0, 5)} · ` : ""}{hora(e.pickupMin)}</b> <span className="text-gray-500">· nº {e.number}</span></p>
          <p className="truncate font-semibold">{e.customerName ?? "Cliente sem nome"} <span className="font-normal text-gray-500">{telBonito(e.phone)}</span></p>
          <p className="truncate text-sm text-gray-700">{resumoProdutos(e.items)}</p>
          <p className="truncate text-xs text-gray-500">{resumoSabores(e.items)}{e.items.some((x) => x.fruits) ? " · com frutas" : ""}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold">{R$(e.totalCents)}</p>
          <p className={cx("text-xs font-bold", e.fin.quitado ? "text-emerald-700" : "text-amber-800")}>{e.fin.quitado ? "PAGA" : `Falta ${R$(e.fin.saldoCents)}`}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Selo tom={tomAt}>{rotAt}</Selo>
        <Selo tom={tomPg}>{rotPg}</Selo>
        {e.serviceStatus === "CONFIRMADA" && <Selo tom={e.productionStatus === "PRONTA" ? "verde" : "cinza"}>{ROTULO_PRODUCAO[e.productionStatus]}</Selo>}
        {e.serviceStatus === "CONFIRMADA" && (e.fulfillmentStatus === "RETIRADA" || e.fulfillmentStatus === "ENTREGUE") && <Selo tom="verde">{ROTULO_FINAL[e.fulfillmentStatus]}</Selo>}
        {e.impressao !== undefined && e.serviceStatus !== "CANCELADA" && e.serviceStatus !== "RASCUNHO" && <SeloImpressao r={e.impressao} />}
        {e.violacoes.length > 0 && <Selo tom="ambar">Precisa de autorização</Selo>}
        {e.faltando.length > 0 && <Selo tom="ambar">Faltam dados</Selo>}
        {e.fin.temComprovanteEmConferencia && <Selo tom="azul">Comprovante em conferência</Selo>}
        {e.keyword && <Selo tom="bordo">🔑 {e.keyword}</Selo>}
        <span className="ml-auto text-xs text-gray-500">{e.attendantName ?? e.attendant?.nome ?? e.attendantNote ?? "sem atendente"}</span>
      </div>
    </button>
  );
}
