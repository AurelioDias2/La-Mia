"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alerta, Btn, BotaoCopiar, Campo, Card, Carregando, Selo, Vazio, chamar, cx, editar, hojeIso, inputCls, postar } from "@/components/enc/ui";
import { confirmarAcao } from "@/lib/dialogo";

const DIA_CURTO = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const DIA_LONGO = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const somaDias = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const segunda = (iso: string) => somaDias(iso, -((dow(iso) + 6) % 7));
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
// Domingo é o último dia da semana: nesse dia a tela já abre na semana que começa amanhã.
const semanaPadrao = () => { const h = hojeIso(); return segunda(dow(h) === 0 ? somaDias(h, 1) : h); };
const curta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

type Setor = { key: string; rotulo: string; minimo: number; fechaDia: number | null };
type Regras = { maxSeguidos: number; folgasJuntas: boolean; domingosMes: number };
type PessoaSemana = { id: string; nome: string; setor: string; coringa: boolean; nota: string | null; de: string | null; ate: string | null; folgas: { data: string; origem: string }[] };
type Aviso = { tipo: string; gravidade: "erro" | "aviso" | "info"; texto: string };
type Escala = { montada: boolean; dias: string[]; regras: Regras; setores: Setor[]; pessoas: PessoaSemana[]; avisos: Aviso[]; texto: string };
type PessoaCad = { id: string; nome: string; setor: string; coringa: boolean; de: string | null; ate: string | null; ativa: boolean; nota: string | null };

export function Painel() {
  const [aba, setAba] = useState<"escala" | "equipe" | "regras">("escala");
  const abas = [["escala", "Escala da semana"], ["equipe", "Equipe"], ["regras", "Regras"]] as const;
  return (
    <div className="space-y-4">
      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-[#E5E7EB] bg-white p-1" aria-label="Seções">
        {abas.map(([k, r]) => (
          <button key={k} type="button" onClick={() => setAba(k)} className={cx("min-h-[44px] flex-1 whitespace-nowrap rounded-lg px-4 text-sm font-semibold transition", aba === k ? "bg-[#651D35] text-white" : "text-[#20232B] hover:bg-[#F7F8FA]")}>{r}</button>
        ))}
      </nav>
      {aba === "escala" && <AbaEscala irEquipe={() => setAba("equipe")} />}
      {aba === "equipe" && <AbaEquipe />}
      {aba === "regras" && <AbaRegras />}
    </div>
  );
}

// ---------------------------------------------------------------- escala
function AbaEscala({ irEquipe }: { irEquipe: () => void }) {
  const [semana, setSemana] = useState(semanaPadrao);
  const [e, setE] = useState<Escala | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const carregar = useCallback(async () => {
    const r = await chamar<Escala>(`/api/folgas/escala?dia=${semana}`);
    if (!r.ok) { setErro(r.erro); return; }
    setErro(null); setE(r.dados);
  }, [semana]);
  useEffect(() => { setE(null); carregar(); }, [carregar]);

  async function gerar(semanas: number, manterAjustes: boolean) {
    setBusy(true); setMsg(null); setErro(null);
    const r = await postar("/api/folgas/escala/gerar", { dia: semana, semanas, manterAjustes });
    setBusy(false);
    if (!r.ok) return setErro(r.erro);
    setMsg(semanas > 1 ? `Escala montada para ${semanas} semanas.` : "Escala da semana montada.");
    carregar();
  }
  async function automatico(outra = false) {
    setBusy(true); setMsg(null); setErro(null);
    const r = await postar<{ semanas: number; folgasCriadas: number; gravadas: number; pessoas: number }>("/api/folgas/escala/automatico", { dia: semana, semanas: 4, ...(outra ? { variacao: 1 + Math.floor(Math.random() * 99999) } : {}) });
    setBusy(false);
    if (!r.ok) { setErro(r.erro); carregar(); return; }
    setMsg(`Pronto: ${r.dados.semanas} semanas montadas a partir de ${curta(semana)} (${r.dados.gravadas} folgas gravadas para ${r.dados.pessoas} pessoas).`);
    carregar();
  }
  async function alternar(p: PessoaSemana, dia: string) {
    const tem = p.folgas.some((f) => f.data === dia);
    const r = await postar("/api/folgas/escala/folga", { staffId: p.id, dia, folga: !tem });
    if (!r.ok) return setErro(r.erro);
    setMsg(null); carregar();
  }

  const porSetor = useMemo(() => (e ? e.setores.map((s) => ({ s, pessoas: e.pessoas.filter((p) => p.setor === s.key) })).filter((x) => x.pessoas.length > 0) : []), [e]);
  const semPessoas = e && e.pessoas.length === 0;

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <Btn aria-label="Semana anterior" onClick={() => setSemana(somaDias(semana, -7))}>‹</Btn>
          <div className="min-w-[170px] text-center"><p className="text-sm font-semibold">{curta(semana)} a {curta(somaDias(semana, 6))}/{somaDias(semana, 6).slice(0, 4)}</p><p className="text-xs text-gray-500">segunda a domingo</p></div>
          <Btn aria-label="Próxima semana" onClick={() => setSemana(somaDias(semana, 7))}>›</Btn>
          <Btn variante="fantasma" onClick={() => setSemana(semanaPadrao())}>Semana de hoje</Btn>
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn variante="primario" disabled={busy || !!semPessoas} onClick={() => automatico(false)}>{busy ? "Montando…" : "Montar tudo automático (4 semanas)"}</Btn>
          <Btn disabled={busy || !!semPessoas} onClick={() => automatico(true)}>Gerar outra escala (diferente)</Btn>
          <Btn disabled={busy || !!semPessoas} onClick={() => gerar(1, true)}>Montar só esta semana</Btn>
          <Btn disabled={busy || !!semPessoas} onClick={() => gerar(4, true)}>Montar 4 semanas</Btn>
          {e && <BotaoCopiar texto={e.texto} rotulo="Copiar texto para o WhatsApp" />}
        </div>
      </Card>

      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {msg && <Alerta tipo="ok">{msg}</Alerta>}
      {!e && !erro && <Carregando />}
      {semPessoas && <Vazio titulo="Ainda não há equipe cadastrada"><Btn variante="primario" onClick={irEquipe}>Cadastrar a equipe</Btn></Vazio>}

      {e && e.avisos.length > 0 && (
        <Card className="space-y-2">
          <p className="text-sm font-semibold">Pontos de atenção desta semana ({e.avisos.length})</p>
          <ul className="space-y-1 text-sm">
            {e.avisos.map((a, i) => (
              <li key={i} className="flex items-start gap-2"><Selo tom={a.gravidade === "erro" ? "vermelho" : a.gravidade === "aviso" ? "ambar" : "azul"}>{a.gravidade === "erro" ? "Corrigir" : a.gravidade === "aviso" ? "Atenção" : "Aviso"}</Selo><span className="pt-0.5">{a.texto}</span></li>
            ))}
          </ul>
        </Card>
      )}
      {e && e.pessoas.length > 0 && e.montada && e.avisos.length === 0 && <Alerta tipo="ok">Escala dentro de todas as regras.</Alerta>}

      {e && porSetor.map(({ s, pessoas }) => (
        <Card key={s.key} className="overflow-x-auto p-0">
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-4 py-3">
            <p className="font-semibold">{s.rotulo}</p>
            <p className="text-xs text-gray-500">mínimo {s.minimo} trabalhando por dia{s.fechaDia !== null ? ` · fecha na ${DIA_LONGO[s.fechaDia].toLowerCase()}` : ""}</p>
          </div>
          <table className="w-full min-w-[420px] text-sm">
            <thead>
              <tr className="text-xs text-gray-500">
                <th className="px-3 py-2 text-left font-medium">Pessoa</th>
                {e.dias.map((d) => <th key={d} className={cx("px-1 py-2 text-center font-medium", dow(d) === 0 && "text-[#651D35]")}><span className="block capitalize">{DIA_CURTO[dow(d)]}</span><span className="block">{curta(d)}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {pessoas.map((p) => (
                <tr key={p.id} className="border-t border-[#E5E7EB]">
                  <td className="px-3 py-1.5"><span className="font-medium">{p.nome}</span>{(p.coringa || p.nota || p.ate) && <span className="block text-xs text-gray-500">{[p.coringa ? "coringa" : null, p.nota, p.ate ? `até ${curta(p.ate)}` : null].filter(Boolean).join(" · ")}</span>}</td>
                  {e.dias.map((d) => {
                    const fora = (p.de && p.de > d) || (p.ate && p.ate < d);
                    const fechado = s.fechaDia !== null && dow(d) === s.fechaDia;
                    const f = p.folgas.find((x) => x.data === d);
                    if (fora) return <td key={d} className="px-1 py-1 text-center text-xs text-gray-300">—</td>;
                    if (fechado) return <td key={d} className="px-1 py-1 text-center"><span className="text-xs text-gray-500">Fechado</span></td>;
                    return (
                      <td key={d} className="px-1 py-1 text-center">
                        <button type="button" onClick={() => alternar(p, d)} title={f ? `Folga (${f.origem === "MANUAL" ? "ajustada por você" : "montada pelo site"}). Toque para tirar.` : "Trabalha. Toque para dar folga."}
                          className={cx("min-h-[44px] w-full min-w-[40px] rounded-lg text-xs font-semibold transition", f ? "bg-[#651D35] text-white" : "bg-[#F7F8FA] text-gray-500 hover:bg-gray-200")}>
                          {f ? (f.origem === "MANUAL" ? "Folga ✎" : "Folga") : "Trab."}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#E5E7EB] bg-[#F7F8FA] text-xs">
                <td className="px-3 py-2 font-semibold">Trabalhando</td>
                {e.dias.map((d) => {
                  if (s.fechaDia !== null && dow(d) === s.fechaDia) return <td key={d} className="px-1 py-2 text-center text-gray-500">—</td>;
                  const ativos = pessoas.filter((p) => !((p.de && p.de > d) || (p.ate && p.ate < d)));
                  const n = ativos.filter((p) => !p.folgas.some((f) => f.data === d)).length;
                  return <td key={d} className={cx("px-1 py-2 text-center font-semibold", n < s.minimo ? "text-red-700" : "text-[#20232B]")}>{n}{n < s.minimo ? " ⚠" : ""}</td>;
                })}
              </tr>
            </tfoot>
          </table>
        </Card>
      ))}

      {e && e.pessoas.length > 0 && (
        <Card className="space-y-2">
          <p className="font-semibold">Baixar em Excel</p>
          <p className="text-sm text-gray-600">A planilha traz 4 abas: a grade da escala, a lista de folgas (boa para filtrar), o resumo por pessoa e a equipe.</p>
          <div className="flex flex-wrap gap-2">
            {[
              ["Esta semana", `${e.dias[0]}`, `${e.dias[6]}`],
              ["4 semanas a partir daqui", `${e.dias[0]}`, somaDias(e.dias[0], 27)],
              [`Mês inteiro (${MESES[Number(e.dias[3].slice(5, 7)) - 1]})`, `${e.dias[3].slice(0, 7)}-01`, new Date(Date.UTC(Number(e.dias[3].slice(0, 4)), Number(e.dias[3].slice(5, 7)), 0)).toISOString().slice(0, 10)],
            ].map(([rot, de, ate]) => <a key={rot} href={`/api/folgas/exportar?de=${de}&ate=${ate}`} className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-sm font-semibold text-[#20232B] hover:bg-[#F7F8FA]">⬇ {rot}</a>)}
          </div>
        </Card>
      )}

      {e && e.pessoas.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Btn variante="perigo" disabled={busy} onClick={async () => { if (await confirmarAcao("Refazer a escala desta semana do zero? Os ajustes que você fez à mão nesta semana também serão refeitos.", { botao: "Refazer do zero", perigo: true })) gerar(1, false); }}>Refazer do zero (apaga meus ajustes)</Btn>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- equipe
function AbaEquipe() {
  const [pessoas, setPessoas] = useState<PessoaCad[] | null>(null);
  const [setores, setSetores] = useState<Setor[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [previa, setPrevia] = useState<{ pessoas: { nome: string; setor: string; nota: string | null; coringa: boolean; ate: string | null; jaExiste: boolean }[]; setores: { key: string; rotulo: string }[]; avisos: string[] } | null>(null);
  const [nova, setNova] = useState({ nome: "", setor: "" });
  const [verInativas, setVerInativas] = useState(false);

  const carregar = useCallback(async () => {
    const r = await chamar<{ pessoas: PessoaCad[]; setores: Setor[] }>("/api/folgas/equipe");
    if (!r.ok) return setErro(r.erro);
    setPessoas(r.dados.pessoas); setSetores(r.dados.setores);
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function conferir() {
    setErro(null); setMsg(null);
    const r = await postar("/api/folgas/equipe", { texto });
    if (!r.ok) return setErro(r.erro);
    setPrevia(r.dados);
  }
  async function cadastrar() {
    const r = await postar("/api/folgas/equipe", { texto, confirmar: true });
    if (!r.ok) return setErro(r.erro);
    setMsg(`${r.dados.cadastradas} pessoa(s) cadastrada(s).`); setPrevia(null); setTexto(""); carregar();
  }
  async function salvar(id: string, campos: Record<string, unknown>) {
    const r = await editar(`/api/folgas/equipe/${id}`, campos);
    if (!r.ok) return setErro(r.erro);
    setErro(null); carregar();
  }
  async function adicionar() {
    const r = await postar("/api/folgas/equipe", { pessoa: nova });
    if (!r.ok) return setErro(r.erro);
    setNova({ nome: "", setor: nova.setor }); carregar();
  }

  if (!pessoas) return erro ? <Alerta tipo="erro">{erro}</Alerta> : <Carregando />;
  const lista = pessoas.filter((p) => verInativas || p.ativa);
  return (
    <div className="space-y-4">
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {msg && <Alerta tipo="ok">{msg}</Alerta>}

      <Card className="space-y-3">
        <p className="font-semibold">Importar lista de funcionários</p>
        <p className="text-sm text-gray-600">Cole o quadro no formato “1. SETOR” e, embaixo, “1. Nome (observação)”. Quem já está cadastrado é pulado. “(coringa)” marca quem cobre qualquer setor; “(permanece até 17/12/2026)” define o último dia.</p>
        <textarea className={`${inputCls} min-h-[160px] py-2 font-mono text-xs`} value={texto} onChange={(ev) => { setTexto(ev.target.value); setPrevia(null); }} placeholder={"1. ATENDIMENTO\n1. Nome da pessoa\n2. Outra pessoa (coringa)\n\n2. PRODUÇÃO\n1. Nome da pessoa"} />
        <Btn variante="primario" disabled={texto.trim().length < 5} onClick={conferir}>Conferir o que o sistema entendeu</Btn>
        {previa && (
          <div className="space-y-2">
            {previa.avisos.map((a, i) => <Alerta key={i} tipo="aviso">{a}</Alerta>)}
            {previa.setores.map((s) => (
              <div key={s.key} className="text-sm"><p className="font-semibold">{s.rotulo}</p>
                <ul className="ml-4 list-disc">{previa.pessoas.filter((p) => p.setor === s.key).map((p) => <li key={p.nome}>{p.nome}{p.coringa ? " · coringa" : ""}{p.nota ? ` · ${p.nota}` : ""}{p.ate ? ` · até ${curta(p.ate)}` : ""}{p.jaExiste ? <span className="text-gray-500"> (já cadastrada)</span> : ""}</li>)}</ul>
              </div>
            ))}
            <Btn variante="primario" onClick={cadastrar}>Cadastrar {previa.pessoas.filter((p) => !p.jaExiste).length} pessoa(s)</Btn>
          </div>
        )}
      </Card>

      {setores.length > 0 && (
        <Card className="space-y-2">
          <p className="font-semibold">Adicionar uma pessoa</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <input className={inputCls} placeholder="Nome" value={nova.nome} onChange={(ev) => setNova({ ...nova, nome: ev.target.value })} />
            <select className={inputCls} value={nova.setor} onChange={(ev) => setNova({ ...nova, setor: ev.target.value })}><option value="">Escolha o setor</option>{setores.map((s) => <option key={s.key} value={s.key}>{s.rotulo}</option>)}</select>
            <Btn variante="primario" disabled={nova.nome.trim().length < 2 || !nova.setor} onClick={adicionar}>Adicionar</Btn>
          </div>
        </Card>
      )}

      <div className="flex items-center justify-between"><p className="text-sm text-gray-600">{lista.length} pessoa(s)</p><label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" checked={verInativas} onChange={(ev) => setVerInativas(ev.target.checked)} /> mostrar quem saiu</label></div>
      {lista.length === 0 && <Vazio titulo="Nenhuma pessoa cadastrada" />}
      {setores.map((s) => {
        const doSetor = lista.filter((p) => p.setor === s.key);
        if (doSetor.length === 0) return null;
        return (
          <Card key={s.key} className="space-y-2">
            <p className="font-semibold">{s.rotulo} <span className="text-sm font-normal text-gray-500">({doSetor.filter((p) => p.ativa).length})</span></p>
            {doSetor.map((p) => <LinhaPessoa key={p.id + p.nome + p.ate + p.ativa + p.coringa + p.setor} p={p} setores={setores} salvar={salvar} />)}
          </Card>
        );
      })}
    </div>
  );
}

function LinhaPessoa({ p, setores, salvar }: { p: PessoaCad; setores: Setor[]; salvar: (id: string, c: Record<string, unknown>) => void }) {
  const [f, setF] = useState({ nome: p.nome, setor: p.setor, nota: p.nota ?? "", ate: p.ate ?? "", de: p.de ?? "" });
  const mudou = f.nome !== p.nome || f.setor !== p.setor || f.nota !== (p.nota ?? "") || f.ate !== (p.ate ?? "") || f.de !== (p.de ?? "");
  return (
    <div className={cx("grid gap-2 rounded-lg border border-[#E5E7EB] p-3 sm:grid-cols-6", !p.ativa && "opacity-60")}>
      <input className={cx(inputCls, "sm:col-span-2")} aria-label="Nome" value={f.nome} onChange={(ev) => setF({ ...f, nome: ev.target.value })} />
      <select className={inputCls} aria-label="Setor" value={f.setor} onChange={(ev) => setF({ ...f, setor: ev.target.value })}>{setores.map((s) => <option key={s.key} value={s.key}>{s.rotulo}</option>)}</select>
      <input className={inputCls} aria-label="Observação" placeholder="Observação" value={f.nota} onChange={(ev) => setF({ ...f, nota: ev.target.value })} />
      <input type="date" className={inputCls} aria-label="Último dia (opcional)" title="Último dia (opcional)" value={f.ate} onChange={(ev) => setF({ ...f, ate: ev.target.value })} />
      <div className="flex flex-wrap items-center gap-2">
        {mudou && <Btn variante="primario" onClick={() => salvar(p.id, { nome: f.nome, setor: f.setor, nota: f.nota || null, ate: f.ate || null, de: f.de || null })}>Salvar</Btn>}
        <label className="flex min-h-[44px] items-center gap-1 text-xs"><input type="checkbox" checked={p.coringa} onChange={(ev) => salvar(p.id, { coringa: ev.target.checked })} /> coringa</label>
        <Btn variante="fantasma" onClick={() => salvar(p.id, { ativa: !p.ativa })}>{p.ativa ? "Saiu da equipe" : "Voltou"}</Btn>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- regras
function AbaRegras() {
  const [d, setD] = useState<{ regras: Regras; setores: Setor[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [novo, setNovo] = useState("");
  const carregar = useCallback(async () => { const r = await chamar<{ regras: Regras; setores: Setor[] }>("/api/folgas/regras"); if (!r.ok) return setErro(r.erro); setD(r.dados); }, []);
  useEffect(() => { carregar(); }, [carregar]);
  async function salvar() {
    if (!d) return;
    const r = await chamar("/api/folgas/regras", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ regras: d.regras, setores: d.setores.map((s) => ({ key: s.key, minimo: s.minimo, fechaDia: s.fechaDia })) }) });
    if (!r.ok) return setErro(r.erro);
    setErro(null); setMsg("Regras salvas. Vale para as próximas escalas que você montar."); 
  }
  if (!d) return erro ? <Alerta tipo="erro">{erro}</Alerta> : <Carregando />;
  const num = (v: string) => Math.max(0, Number.parseInt(v || "0", 10) || 0);
  return (
    <div className="space-y-4">
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {msg && <Alerta tipo="ok">{msg}</Alerta>}
      <Card className="space-y-3">
        <p className="font-semibold">Regras gerais</p>
        <p className="text-sm text-gray-600">Escala 5x2: cada pessoa trabalha 5 dias e folga 2 por semana (segunda a domingo).</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo rotulo="Máximo de dias seguidos trabalhando"><input type="number" min={2} max={14} className={inputCls} value={d.regras.maxSeguidos} onChange={(ev) => setD({ ...d, regras: { ...d.regras, maxSeguidos: num(ev.target.value) } })} /></Campo>
          <Campo rotulo="Domingos de folga por mês (mínimo)"><input type="number" min={0} max={5} className={inputCls} value={d.regras.domingosMes} onChange={(ev) => setD({ ...d, regras: { ...d.regras, domingosMes: num(ev.target.value) } })} /></Campo>
          <label className="flex min-h-[44px] items-center gap-2 self-end text-sm"><input type="checkbox" checked={d.regras.folgasJuntas} onChange={(ev) => setD({ ...d, regras: { ...d.regras, folgasJuntas: ev.target.checked } })} /> As 2 folgas devem ser em dias seguidos</label>
        </div>
      </Card>
      <Card className="space-y-3">
        <p className="font-semibold">Regras por setor</p>
        {d.setores.length === 0 && <p className="text-sm text-gray-500">Importe a equipe para os setores aparecerem aqui.</p>}
        {d.setores.map((s, i) => (
          <div key={s.key} className="grid gap-2 rounded-lg border border-[#E5E7EB] p-3 sm:grid-cols-[1fr_1fr_1fr]">
            <p className="self-center font-medium">{s.rotulo}</p>
            <Campo rotulo="Mínimo de pessoas trabalhando por dia"><input type="number" min={0} className={inputCls} value={s.minimo} onChange={(ev) => setD({ ...d, setores: d.setores.map((x, k) => (k === i ? { ...x, minimo: num(ev.target.value) } : x)) })} /></Campo>
            <Campo rotulo="Dia em que o setor todo folga"><select className={inputCls} value={s.fechaDia ?? ""} onChange={(ev) => setD({ ...d, setores: d.setores.map((x, k) => (k === i ? { ...x, fechaDia: ev.target.value === "" ? null : Number(ev.target.value) } : x)) })}><option value="">Nenhum</option>{DIA_LONGO.map((n, k) => <option key={k} value={k}>{n}</option>)}</select></Campo>
          </div>
        ))}
        <Btn variante="primario" onClick={salvar}>Salvar regras</Btn>
      </Card>
      <Card className="space-y-2">
        <p className="font-semibold">Novo setor</p>
        <div className="flex gap-2"><input className={inputCls} placeholder="Nome do setor" value={novo} onChange={(ev) => setNovo(ev.target.value)} /><Btn disabled={novo.trim().length < 2} onClick={async () => { const r = await postar("/api/folgas/regras", { rotulo: novo }); if (!r.ok) return setErro(r.erro); setNovo(""); carregar(); }}>Criar</Btn></div>
      </Card>
    </div>
  );
}
