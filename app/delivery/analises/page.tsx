"use client";

import { useEffect, useState } from "react";
import { rotuloMotivo } from "@/lib/comanda-campos";
import { formatBRL } from "@/lib/money";

type Linha = {
  motoboyId: string; nome: string; dias: number; ifood: number; manuais: number; sitePropriaCents: number; sitePropriaQtd: number; taxasInternasCents: number; taxasManuaisCents: number; taxasManuaisQtd: number;
  reentregaCents: number; retornoCents: number; extrasCents: number; totalCents: number; diferencaIfoodCents: number;
};
type Manual = {
  id: string; data: string; motoboyNome: string; origem: "IFOOD" | "MANUAL"; numero: string | null; bairro: string | null; valorCents: number | null; ifoodCents: number | null;
  tabelaCents: number | null; evidenceId: string; reviewStatus: string; motivos: string[];
};
type Dados = {
  de: string; ate: string; expedientes: number; motoboys: Linha[]; taxasManuais: Manual[];
  totais: { sitePropriaCents: number; taxasInternasCents: number; taxasManuaisCents: number; taxasManuaisQtd: number; reentregaCents: number; retornoCents: number; extrasCents: number; totalCents: number; diferencaIfoodCents: number };
};

const hojeISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const dataBR = (iso: string) => iso.split("-").reverse().join("/");

export default function AnalisesPage() {
  const [de, setDe] = useState(hojeISO());
  const [ate, setAte] = useState(hojeISO());
  const [dados, setDados] = useState<Dados | null>(null);
  const [nivel, setNivel] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    setErro(null);
    const res = await fetch(`/api/delivery/analises?de=${de}&ate=${ate}`);
    const d = await res.json();
    if (!res.ok) { setDados(null); setErro(d?.message ?? "Não foi possível carregar."); return; }
    setDados(d);
  }
  useEffect(() => {
    carregar();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function aprovar(id: string) {
    const nota = prompt("Conferi a foto e o valor do bairro. Observação (opcional):") ?? "";
    const res = await fetch(`/api/delivery/pedidos/${id}/aprovar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: nota }) });
    if (!res.ok) alert((await res.json().catch(() => null))?.message ?? "Não foi possível aprovar.");
    carregar();
  }

  async function cadastrarBairro(m: Manual) {
    const nome = prompt("Cadastrar esse bairro na tabela oficial. Nome do bairro:", m.bairro ?? "");
    if (!nome) return;
    const valor = prompt(`Taxa oficial do bairro ${nome} (R$):`, m.valorCents != null ? (m.valorCents / 100).toFixed(2).replace(".", ",") : "");
    if (!valor) return;
    const res = await fetch("/api/delivery/bairros", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: nome, fee: valor, aliases: [] }) });
    alert(res.ok ? "Bairro cadastrado. As próximas entregas dele já usam essa taxa (as antigas não mudam)." : ((await res.json().catch(() => null))?.message ?? "Não foi possível cadastrar."));
  }

  if (erro && !dados) return <div className="card"><p className="text-sm text-vinho-500">{erro}</p></div>;

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-semibold text-vinho-500">Análises dos motoboys</h1>

      <div className="card space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <div><label className="field-label">De</label><input type="date" className="field-input" value={de} onChange={(e) => setDe(e.target.value)} /></div>
          <div><label className="field-label">Até</label><input type="date" className="field-input" value={ate} onChange={(e) => setAte(e.target.value)} /></div>
        </div>
        <button onClick={carregar} className="btn-primary w-full text-sm">Ver análise</button>
        {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      </div>

      {dados && (
        <>
          <p className="text-xs text-carvao-500">{dataBR(dados.de)} a {dataBR(dados.ate)} · {dados.expedientes} expediente{dados.expedientes === 1 ? "" : "s"}</p>

          <div className="card">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-carvao-500">Total do período</p>
            <div className="space-y-1 text-sm">
              <p className="flex justify-between"><span>Entregas do site próprio (fechamentos)</span><span className="font-semibold">{formatBRL(dados.totais.sitePropriaCents)}</span></p>
              <p className="flex justify-between"><span>Taxas das entregas (valor da loja)</span><span className="font-semibold">{formatBRL(dados.totais.taxasInternasCents)}</span></p>
              <p className="flex justify-between"><span>Reentregas</span><span>{formatBRL(dados.totais.reentregaCents)}</span></p>
              <p className="flex justify-between"><span>Retornos</span><span>{formatBRL(dados.totais.retornoCents)}</span></p>
              <p className="flex justify-between"><span>Taxas extras</span><span>{formatBRL(dados.totais.extrasCents)}</span></p>
              <p className="flex justify-between border-t border-carvao-100 pt-1 font-semibold text-vinho-500"><span>Total pros motoboys</span><span>{formatBRL(dados.totais.totalCents)}</span></p>
            </div>
            <p className="mt-2 rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">
              Taxas digitadas na mão (fora da tabela): {dados.totais.taxasManuaisQtd} entrega{dados.totais.taxasManuaisQtd === 1 ? "" : "s"}, {formatBRL(dados.totais.taxasManuaisCents)} — veja a lista abaixo para avaliar.
            </p>
            <p className="mt-1 text-[11px] text-carvao-500">
              Diferença entre o que o iFood cobrou e o que a loja paga: {formatBRL(dados.totais.diferencaIfoodCents)}. É só pra análise; não é lucro automático.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Por motoboy</p>
            {dados.motoboys.length === 0 && <p className="text-sm text-carvao-500">Nenhuma entrega nesse período.</p>}
            {dados.motoboys.map((m) => (
              <div key={m.motoboyId} className="card">
                <div className="flex items-center justify-between">
                  <p className="font-display text-lg font-semibold text-vinho-500">{m.nome}</p>
                  <p className="font-display text-lg font-semibold text-carvao-900">{formatBRL(m.totalCents)}</p>
                </div>
                <p className="text-xs text-carvao-500">{m.dias} dia{m.dias === 1 ? "" : "s"} · {m.ifood} iFood · {m.manuais} manual{m.manuais === 1 ? "" : "is"}</p>
                <div className="mt-1 space-y-0.5 text-sm">
                  <p className="flex justify-between"><span>Site próprio ({m.sitePropriaQtd})</span><span>{formatBRL(m.sitePropriaCents)}</span></p>
                  <p className="flex justify-between"><span>Taxas das entregas</span><span>{formatBRL(m.taxasInternasCents)}</span></p>
                  {m.taxasManuaisQtd > 0 && <p className="flex justify-between text-crosta-600"><span>↳ digitadas na mão ({m.taxasManuaisQtd})</span><span>{formatBRL(m.taxasManuaisCents)}</span></p>}
                  <p className="flex justify-between"><span>Reentregas + retornos</span><span>{formatBRL(m.reentregaCents + m.retornoCents)}</span></p>
                  <p className="flex justify-between"><span>Taxas extras</span><span>{formatBRL(m.extrasCents)}</span></p>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Taxas digitadas na mão — para avaliar</p>
            {dados.taxasManuais.length === 0 && <p className="text-sm text-carvao-500">Nenhuma nesse período. Todas as entregas usaram a tabela.</p>}
            {dados.taxasManuais.map((t) => (
              <div key={t.id} className="card">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-carvao-900">{t.bairro ?? "Sem bairro"} · {t.motoboyNome}</p>
                    <p className="text-xs text-carvao-500">
                      {dataBR(t.data)} · {t.origem === "MANUAL" ? "Manual" : "iFood"}{t.numero && ` #${t.numero}`}
                      {t.ifoodCents != null && ` · iFood cobrou ${formatBRL(t.ifoodCents)}`}
                      {t.tabelaCents != null && ` · tabela hoje ${formatBRL(t.tabelaCents)}`}
                    </p>
                  </div>
                  <p className="shrink-0 font-display text-lg font-semibold text-vinho-500">{t.valorCents != null ? formatBRL(t.valorCents) : "—"}</p>
                </div>
                {t.reviewStatus === "PENDENTE" && <ul className="mt-1 list-disc pl-4 text-xs text-crosta-600">{t.motivos.map((c) => <li key={c}>{rotuloMotivo(c)}</li>)}</ul>}
                {t.reviewStatus === "APROVADO" && <p className="text-xs font-semibold text-oliva-500">Conferido pela Administração</p>}
                <div className="mt-1 flex flex-wrap gap-3 text-xs font-semibold">
                  <a href={`/api/delivery/evidence/${t.evidenceId}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver comanda</a>
                  {nivel === "ADMIN" && t.reviewStatus === "PENDENTE" && <button onClick={() => aprovar(t.id)} className="text-oliva-500 hover:underline">Aprovar valor</button>}
                  {nivel === "ADMIN" && t.tabelaCents === null && <button onClick={() => cadastrarBairro(t)} className="text-vinho-500 hover:underline">Cadastrar bairro na tabela</button>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
