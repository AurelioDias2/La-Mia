"use client";

import { pedirTexto, avisar } from "@/lib/dialogo";
import { useEffect, useState } from "react";
import { rotuloMotivo } from "@/lib/comanda-campos";
import { TIPOS_ERRO, ORIGENS_PEDIDO, ROTULO_RESPONSABILIDADE } from "@/lib/delivery-labels";
import { formatBRL } from "@/lib/money";
import { ExportarBotoes } from "@/components/ExportarBotoes";
import { GraficoBarras } from "@/components/GraficoBarras";

type Linha = {
  motoboyId: string; nome: string; dias: number; ifood: number; manuais: number; sitePropriaCents: number; sitePropriaQtd: number; cartaoCents: number; taxasInternasCents: number; taxasManuaisCents: number; taxasManuaisQtd: number;
  reentregaCents: number; retornoCents: number; extrasCents: number; ajudaCombustivelCents: number; ajusteAdmCents?: number; totalCents: number; diferencaIfoodCents: number;
};
type Manual = {
  id: string; data: string; motoboyNome: string; origem: "IFOOD" | "MANUAL"; numero: string | null; bairro: string | null; valorCents: number | null; ifoodCents: number | null;
  tabelaCents: number | null; evidenceId: string; reviewStatus: string; motivos: string[];
};
type Grupo = { chave: string; qtd: number; prejuizoCents: number };
type Erros = {
  totais: { qtd: number; entregasNoPeriodo: number; produtosCents: number; reentregaCents: number; retornoCents: number; outrasCents: number; prejuizoCents: number };
  porTipo: Grupo[]; porSetor: Grupo[]; taxasPorMotoboy: { nome: string; qtd: number; taxaCents: number }[]; insights: string[];
  lista: {
    id: string; data: string; origem: string; numero: string | null; cliente: string | null; tipoErro: string; descricao: string; setor: string | null; envolvido: string | null;
    responsabilidade: string; motoboyReenvio: string; motoboyOriginal: string | null; produtos: string[]; produtosCents: number; reentregaCents: number; retornoCents: number;
    outrasCents: number; prejuizoCents: number; evidenceId: string;
  }[];
};
type Dados = {
  erros: Erros;
  porDia: { data: string; totalCents: number }[];
  de: string; ate: string; expedientes: number; motoboys: Linha[]; taxasManuais: Manual[];
  totais: { sitePropriaCents: number; cartaoCents: number; taxasInternasCents: number; taxasManuaisCents: number; taxasManuaisQtd: number; reentregaCents: number; retornoCents: number; extrasCents: number; ajudaCombustivelCents: number; ajusteAdmCents?: number; totalCents: number; diferencaIfoodCents: number };
};

const hojeISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const dataBR = (iso: string) => iso.split("-").reverse().join("/");
const somaDias = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
// Atalhos de período (datas no fuso da loja).
function atalho(nome: "hoje" | "ontem" | "3dias" | "semana" | "mes"): { de: string; ate: string } {
  const h = hojeISO();
  if (nome === "hoje") return { de: h, ate: h };
  if (nome === "ontem") return { de: somaDias(h, -1), ate: somaDias(h, -1) };
  if (nome === "3dias") return { de: somaDias(h, -2), ate: h };
  if (nome === "semana") return { de: somaDias(h, -((new Date(`${h}T00:00:00Z`).getUTCDay() + 6) % 7)), ate: h };
  return { de: `${h.slice(0, 8)}01`, ate: h };
}

export default function AnalisesPage() {
  const [de, setDe] = useState(hojeISO());
  const [ate, setAte] = useState(hojeISO());
  const [dados, setDados] = useState<Dados | null>(null);
  const [nivel, setNivel] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState(""); // "" = todos os motoboys

  async function carregar(deX = de, ateX = ate) {
    setErro(null);
    const res = await fetch(`/api/delivery/analises?de=${deX}&ate=${ateX}`);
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
    const nota = await pedirTexto("Conferi a foto e o valor do bairro. Observação (opcional):", { opcional: true });
    if (nota === null) return;
    const res = await fetch(`/api/delivery/pedidos/${id}/aprovar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: nota }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível aprovar.");
    carregar();
  }

  async function cadastrarBairro(m: Manual) {
    const nome = await pedirTexto("Cadastrar esse bairro na tabela oficial. Nome do bairro:", { valorInicial: m.bairro ?? "" });
    if (!nome) return;
    const valor = await pedirTexto(`Taxa oficial do bairro ${nome} (R$):`, { valorInicial: m.valorCents != null ? (m.valorCents / 100).toFixed(2).replace(".", ",") : "" });
    if (!valor) return;
    const res = await fetch("/api/delivery/bairros", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: nome, fee: valor, aliases: [] }) });
    void avisar(res.ok ? "Bairro cadastrado. As próximas entregas dele já usam essa taxa (as antigas não mudam)." : ((await res.json().catch(() => null))?.message ?? "Não foi possível cadastrar."));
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
        <div className="flex flex-wrap gap-2">
          {([["hoje", "Hoje"], ["ontem", "Ontem"], ["3dias", "Últimos 3 dias"], ["semana", "Esta semana"], ["mes", "Este mês"]] as const).map(([k, rot]) => (
            <button key={k} type="button" onClick={() => { const p = atalho(k); setDe(p.de); setAte(p.ate); carregar(p.de, p.ate); }} className="rounded-full border border-carvao-100 bg-white px-3 py-1 text-xs font-semibold text-carvao-700 hover:bg-crosta-100">{rot}</button>
          ))}
        </div>
        <button onClick={() => carregar()} className="btn-primary w-full text-sm">Ver análise</button>
        {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      </div>

      {dados && (
        <>
          <p className="text-xs text-carvao-500">{dataBR(dados.de)} a {dataBR(dados.ate)} · {dados.expedientes} expediente{dados.expedientes === 1 ? "" : "s"}</p>

          <ExportarBotoes params={{ relatorio: "periodo", de: dados.de, ate: dados.ate }} />

          <details className="card" open>
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-carvao-500">Gráficos</summary>
            <div className="mt-3 space-y-4">
              <GraficoBarras titulo="Total por motoboy" barras={dados.motoboys.map((m) => ({ rotulo: m.nome, centavos: m.totalCents }))} />
              {dados.porDia.length > 1 && <GraficoBarras titulo="Total por dia" barras={dados.porDia.map((d) => ({ rotulo: dataBR(d.data), centavos: d.totalCents }))} />}
              {dados.erros.porTipo.length > 0 && <GraficoBarras titulo="Prejuízo por tipo de erro" barras={dados.erros.porTipo.map((g) => ({ rotulo: (TIPOS_ERRO as Record<string, string>)[g.chave] ?? g.chave, centavos: g.prejuizoCents }))} />}
            </div>
          </details>

          <div className="card">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-carvao-500">Total do período — todos os motoboys</p>
            <div className="space-y-1 text-sm">
              <p className="flex justify-between"><span>Entregas do site próprio (fechamentos)</span><span className="font-semibold">{formatBRL(dados.totais.sitePropriaCents)}</span></p>
              <p className="flex justify-between"><span>Taxas das entregas (valor da loja)</span><span className="font-semibold">{formatBRL(dados.totais.taxasInternasCents)}</span></p>
              <p className="flex justify-between"><span>Reentregas</span><span>{formatBRL(dados.totais.reentregaCents)}</span></p>
              <p className="flex justify-between"><span>Retornos</span><span>{formatBRL(dados.totais.retornoCents)}</span></p>
              <p className="flex justify-between"><span>Taxas extras</span><span>{formatBRL(dados.totais.extrasCents)}</span></p>
              <p className="flex justify-between"><span>Ajuda de combustível (dias fechados)</span><span>{formatBRL(dados.totais.ajudaCombustivelCents)}</span></p>
              {!!dados.totais.ajusteAdmCents && <p className="flex justify-between text-vinho-500"><span>Ajustes da Administração nos totais</span><span>{formatBRL(dados.totais.ajusteAdmCents)}</span></p>}
              <p className="flex justify-between border-t border-carvao-100 pt-1 font-semibold text-vinho-500"><span>Total pros motoboys (site + iFood + ocorrências)</span><span>{formatBRL(dados.totais.totalCents)}</span></p>
              <p className="flex justify-between text-xs text-carvao-500"><span>Passado no cartão (extratos das maquininhas)</span><span>{formatBRL(dados.totais.cartaoCents)}</span></p>
            </div>
            <p className="mt-2 rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">
              Taxas digitadas na mão (fora da tabela): {dados.totais.taxasManuaisQtd} entrega{dados.totais.taxasManuaisQtd === 1 ? "" : "s"}, {formatBRL(dados.totais.taxasManuaisCents)} — veja a lista abaixo para avaliar.
            </p>
            <p className="mt-1 text-[11px] text-carvao-500">
              Diferença entre o que o iFood cobrou e o que a loja paga: {formatBRL(dados.totais.diferencaIfoodCents)}. É só pra análise; não é lucro automático.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Por motoboy</p>
              <select className="field-input w-auto py-1 text-xs" value={filtro} onChange={(e) => setFiltro(e.target.value)}>
                <option value="">Todos os motoboys</option>
                {dados.motoboys.map((m) => <option key={m.motoboyId} value={m.motoboyId}>{m.nome}</option>)}
              </select>
            </div>
            {dados.motoboys.length === 0 && <p className="text-sm text-carvao-500">Nenhuma entrega nesse período.</p>}
            {dados.motoboys.filter((m) => !filtro || m.motoboyId === filtro).map((m) => (
              <div key={m.motoboyId} className="card">
                <div className="flex items-center justify-between">
                  <p className="font-display text-lg font-semibold text-vinho-500">{m.nome}</p>
                  <p className="font-display text-lg font-semibold text-carvao-900">{formatBRL(m.totalCents)}</p>
                </div>
                <p className="text-xs text-carvao-500">{m.dias} dia{m.dias === 1 ? "" : "s"} · {m.ifood} iFood · {m.manuais} manual{m.manuais === 1 ? "" : "is"}</p>
                <div className="mt-1 space-y-0.5 text-sm">
                  <p className="flex justify-between"><span>Site próprio ({m.sitePropriaQtd})</span><span>{formatBRL(m.sitePropriaCents)}</span></p>
                  {m.cartaoCents > 0 && <p className="flex justify-between text-xs text-carvao-500"><span>Passou no cartão (extrato)</span><span>{formatBRL(m.cartaoCents)}</span></p>}
                  <p className="flex justify-between"><span>Taxas das entregas</span><span>{formatBRL(m.taxasInternasCents)}</span></p>
                  {m.taxasManuaisQtd > 0 && <p className="flex justify-between text-crosta-600"><span>↳ digitadas na mão ({m.taxasManuaisQtd})</span><span>{formatBRL(m.taxasManuaisCents)}</span></p>}
                  <p className="flex justify-between"><span>Reentregas + retornos</span><span>{formatBRL(m.reentregaCents + m.retornoCents)}</span></p>
                  <p className="flex justify-between"><span>Taxas extras</span><span>{formatBRL(m.extrasCents)}</span></p>
                  <p className="flex justify-between"><span>Ajuda de combustível</span><span>{formatBRL(m.ajudaCombustivelCents)}</span></p>
                  {!!m.ajusteAdmCents && <p className="flex justify-between text-vinho-500"><span>Ajuste da Administração</span><span>{formatBRL(m.ajusteAdmCents)}</span></p>}
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Pedidos errados e prejuízo</p>
            {dados.erros.totais.qtd === 0 ? (
              <p className="text-sm text-carvao-500">Nenhum pedido errado nesse período.</p>
            ) : (
              <>
                <div className="card space-y-1 text-sm">
                  <p className="flex justify-between"><span>Cookies afetados (preço da comanda)</span><span>{formatBRL(dados.erros.totais.produtosCents)}</span></p>
                  <p className="flex justify-between"><span>Taxas de reentrega</span><span>{formatBRL(dados.erros.totais.reentregaCents)}</span></p>
                  <p className="flex justify-between"><span>Retornos</span><span>{formatBRL(dados.erros.totais.retornoCents)}</span></p>
                  <p className="flex justify-between"><span>Outras despesas</span><span>{formatBRL(dados.erros.totais.outrasCents)}</span></p>
                  <p className="flex justify-between border-t border-carvao-100 pt-1 font-semibold text-vinho-500"><span>Prejuízo com erros ({dados.erros.totais.qtd})</span><span>{formatBRL(dados.erros.totais.prejuizoCents)}</span></p>
                  <p className="text-[11px] text-carvao-500">O valor dos cookies é só indicador: não entra no pagamento do motoboy. Ao motoboy vai apenas a taxa de reentrega/retorno.</p>
                </div>
                <div className="card space-y-1 bg-crosta-50">
                  <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">O que o sistema percebeu</p>
                  {dados.erros.insights.map((t) => <p key={t} className="text-sm text-carvao-900">• {t}</p>)}
                </div>
                <div className="card">
                  <p className="mb-1 text-xs font-semibold text-carvao-500">Por tipo de erro</p>
                  {dados.erros.porTipo.map((g) => (
                    <p key={g.chave} className="flex justify-between text-sm"><span>{(TIPOS_ERRO as Record<string, string>)[g.chave] ?? g.chave} ({g.qtd})</span><span>{formatBRL(g.prejuizoCents)}</span></p>
                  ))}
                  <p className="mb-1 mt-2 text-xs font-semibold text-carvao-500">Por setor</p>
                  {dados.erros.porSetor.map((g) => (
                    <p key={g.chave} className="flex justify-between text-sm"><span>{g.chave} ({g.qtd})</span><span>{formatBRL(g.prejuizoCents)}</span></p>
                  ))}
                  <p className="mb-1 mt-2 text-xs font-semibold text-carvao-500">Taxa de reentrega paga a quem fez o reenvio</p>
                  {dados.erros.taxasPorMotoboy.map((g) => (
                    <p key={g.nome} className="flex justify-between text-sm"><span>{g.nome} ({g.qtd})</span><span>{formatBRL(g.taxaCents)}</span></p>
                  ))}
                </div>
                {dados.erros.lista.map((e) => (
                  <div key={e.id} className="card">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-carvao-900">{(TIPOS_ERRO as Record<string, string>)[e.tipoErro] ?? e.tipoErro}{e.numero && ` · pedido ${e.numero}`}</p>
                        <p className="text-xs text-carvao-500">
                          {dataBR(e.data)} · {(ORIGENS_PEDIDO as Record<string, string>)[e.origem] ?? e.origem}{e.cliente && ` · ${e.cliente}`}
                        </p>
                        <p className="text-xs text-carvao-500">
                          Reenvio: {e.motoboyReenvio}{e.motoboyOriginal && ` · levou errado: ${e.motoboyOriginal}`}
                        </p>
                      </div>
                      <p className="shrink-0 font-display text-base font-semibold text-vinho-500">{formatBRL(e.prejuizoCents)}</p>
                    </div>
                    <p className="mt-1 text-xs text-carvao-700">{e.descricao}</p>
                    {e.produtos.length > 0 && <p className="text-xs text-carvao-500">{e.produtos.join(" · ")}</p>}
                    <p className="text-xs text-carvao-500">
                      Cookies {formatBRL(e.produtosCents)} · taxa reentrega {formatBRL(e.reentregaCents)}{e.retornoCents > 0 && ` · retorno ${formatBRL(e.retornoCents)}`}{e.outrasCents > 0 && ` · outras ${formatBRL(e.outrasCents)}`}
                    </p>
                    {(e.setor || e.envolvido) && <p className="text-xs text-carvao-500">{e.setor && `Setor: ${e.setor}`}{e.envolvido && ` · Envolvido: ${e.envolvido} (${(ROTULO_RESPONSABILIDADE as Record<string, string>)[e.responsabilidade] ?? e.responsabilidade})`}</p>}
                    <a href={`/api/delivery/evidence/${e.evidenceId}`} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs font-semibold text-carvao-700 hover:underline">Ver nota</a>
                  </div>
                ))}
              </>
            )}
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
