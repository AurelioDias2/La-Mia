"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alerta, Btn, Campo, Card, Carregando, R$, Selo, brData, chamar, cx, hojeIso, hora, inputCls, postar } from "@/components/enc/ui";
import { comandaTeste, paraHtml, type Charset, type Linha } from "@/lib/enc-impressao";
import {
  conectarQz, gravarCharset, gravarModo, imprimirComandas, imprimirTeste, lerCharset, lerModo, listarImpressoras,
  type ComandaParaImprimir, type ConfigImpressora, type ModoImpressao, type ResultadoImpressao,
} from "@/lib/enc-impressao-cliente";

export type ResumoImp = { status: "NAO_IMPRESSA" | "IMPRESSA" | "ALTERADA" | "FALHA"; ultima: { em: string; por: string; modo: string; erro: string | null } | null; vezes: number } | null | undefined;

const ROTULO: Record<string, [string, "cinza" | "verde" | "ambar" | "vermelho"]> = {
  NAO_IMPRESSA: ["Não impressa", "cinza"], IMPRESSA: ["Impressa", "verde"], ALTERADA: ["Alterada após impressão", "ambar"], FALHA: ["Falha na impressão", "vermelho"],
};
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function SeloImpressao({ r }: { r: ResumoImp }) {
  const [rot, tom] = ROTULO[r?.status ?? "NAO_IMPRESSA"];
  return <Selo tom={tom}>{rot}</Selo>;
}

export function useImpressora() {
  const [cfg, setCfg] = useState<ConfigImpressora | null>(null);
  useEffect(() => { chamar("/api/encomendas/impressora").then((r) => r.ok && setCfg(r.dados)); }, []);
  return cfg;
}

const textoErro = (e: unknown) => String((e as any)?.message ?? e);

/** Envia as comandas e devolve um resumo em português. `soPendentes` evita repetir o que já saiu (retomar lote). */
export async function imprimirPorIds(p: { ids: string[]; soPendentes?: boolean; cfg: ConfigImpressora; aoProgredir?: (r: ResultadoImpressao, feitas: number, total: number) => void }) {
  const r = await postar("/api/encomendas/impressao", { ids: p.ids, soPendentes: p.soPendentes });
  if (!r.ok) throw new Error(r.erro ?? "Não consegui montar as comandas.");
  const comandas: ComandaParaImprimir[] = r.dados.itens.map((c: any) => ({ id: c.id, number: c.number, linhas: c.linhas, hash: c.hash }));
  if (comandas.length === 0) return { resultados: [] as ResultadoImpressao[], total: 0 };
  const resultados = await imprimirComandas({ comandas, config: p.cfg, aoProgredir: p.aoProgredir });
  return { resultados, total: comandas.length };
}

/** Botão para a tela da encomenda: imprime a comanda e mostra a situação e o histórico. */
export function BlocoImpressao({ id, impressao, onFeito }: { id: string; impressao: (ResumoImp & { historico?: { id: string; status: string; modo: string; erro: string | null; por: string; em: string }[] }) | null; onFeito: () => void }) {
  const cfg = useImpressora();
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; t: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [ver, setVer] = useState(false);
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const status = impressao?.status ?? "NAO_IMPRESSA";

  async function imprimir() {
    if (!cfg) return;
    if (status === "IMPRESSA" && !window.confirm("Essa comanda já foi impressa. Imprimir de novo?")) return;
    setOcupado(true); setMsg(null);
    try {
      const { resultados } = await imprimirPorIds({ ids: [id], cfg });
      const r = resultados[0];
      setMsg(r?.ok ? { tipo: "ok", t: "Comanda enviada para a impressora." } : { tipo: "erro", t: r?.erro ?? "Não foi possível imprimir." });
    } catch (e) { setMsg({ tipo: "erro", t: textoErro(e) }); }
    setOcupado(false); onFeito();
  }
  async function visualizar() {
    setVer(!ver);
    if (!linhas) { const r = await postar("/api/encomendas/impressao", { ids: [id] }); if (r.ok && r.dados.itens[0]) setLinhas(r.dados.itens[0].linhas); }
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold">Comanda impressa</p>
        <SeloImpressao r={impressao} />
        {impressao?.ultima && <span className="text-xs text-gray-600">{status === "FALHA" ? "tentativa" : "última impressão"} {quando(impressao.ultima.em)} por {impressao.ultima.por}</span>}
      </div>
      {status === "ALTERADA" && <Alerta tipo="aviso">Essa encomenda mudou depois de impressa. Imprima de novo para a produção ter a comanda atualizada.</Alerta>}
      {status === "FALHA" && impressao?.ultima?.erro && <Alerta tipo="erro" titulo="A impressão não foi concluída">{impressao.ultima.erro}</Alerta>}
      <div className="flex flex-wrap gap-2">
        <Btn variante="primario" disabled={!cfg || ocupado} onClick={imprimir}>{ocupado ? "Enviando…" : status === "NAO_IMPRESSA" ? "Imprimir comanda" : "Reimprimir comanda"}</Btn>
        <Btn onClick={visualizar}>{ver ? "Esconder prévia" : "Ver como vai sair"}</Btn>
      </div>
      {msg && <Alerta tipo={msg.tipo}>{msg.t}</Alerta>}
      {ver && linhas && <Previa linhas={linhas} />}
      {impressao?.historico && impressao.historico.length > 0 && (
        <details className="text-sm"><summary className="cursor-pointer font-semibold text-[#651D35]">Histórico de impressões ({impressao.historico.length})</summary>
          <ul className="mt-2 space-y-1 text-xs text-gray-700">{impressao.historico.map((h) => <li key={h.id}>{quando(h.em)} · {h.por} · {h.status === "ENVIADA" ? "enviada à impressora" : <b className="text-red-700">falhou{h.erro ? `: ${h.erro}` : ""}</b>} · {h.modo === "QZ" ? "direta" : "navegador"}</li>)}</ul>
        </details>
      )}
    </Card>
  );
}

export function Previa({ linhas }: { linhas: Linha[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-dashed border-gray-400 bg-white p-3">
      <div className="mx-auto w-[48ch] max-w-full whitespace-pre font-mono text-[11px] leading-tight text-black" dangerouslySetInnerHTML={{ __html: paraHtml(linhas) }} />
    </div>
  );
}

type ItemDia = { id: string; number: number; customerName: string | null; pickupDate: string | null; pickupMin: number | null; serviceStatus: string; totalCents: number; hash: string; impressao: NonNullable<ResumoImp> };

export function PainelImpressao() {
  const [data, setData] = useState(hojeIso());
  const [itens, setItens] = useState<ItemDia[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const cfg = useImpressora();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [prog, setProg] = useState<{ feitas: number; total: number } | null>(null);
  const [falhas, setFalhas] = useState<ResultadoImpressao[]>([]);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro" | "aviso"; t: string } | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const [linhasAbertas, setLinhasAbertas] = useState<Linha[] | null>(null);
  const [modo, setModo] = useState<ModoImpressao>("QZ");
  const [charset, setCharset] = useState<Charset>("cp860");
  useEffect(() => { setModo(lerModo()); setCharset(lerCharset()); }, []);

  const carregar = useCallback(async () => {
    const r = await chamar(`/api/encomendas/impressao?data=${data}`);
    if (!r.ok) return setErro(r.erro);
    setErro(null); setItens(r.dados.itens);
  }, [data]);
  useEffect(() => { setItens(null); setSel(new Set()); setAberta(null); void carregar(); }, [carregar]);

  const cont = useMemo(() => {
    const c = { NAO_IMPRESSA: 0, IMPRESSA: 0, ALTERADA: 0, FALHA: 0 };
    for (const i of itens ?? []) c[i.impressao.status]++;
    return c;
  }, [itens]);
  const ocupado = prog !== null;

  async function executar(ids: string[], o: { soPendentes?: boolean; rotulo: string }) {
    if (!cfg || ids.length === 0) return;
    setAviso(null); setFalhas([]); setProg({ feitas: 0, total: ids.length });
    try {
      const { resultados, total } = await imprimirPorIds({ ids, soPendentes: o.soPendentes, cfg, aoProgredir: (_r, feitas, tot) => setProg({ feitas, total: tot }) });
      const bad = resultados.filter((r) => !r.ok);
      setFalhas(bad);
      if (total === 0) setAviso({ tipo: "aviso", t: "Não há nada para imprimir: todas já foram impressas." });
      else if (bad.length === 0) setAviso({ tipo: "ok", t: `${o.rotulo}: ${total} comanda${total > 1 ? "s enviadas" : " enviada"} para a impressora.` });
      else setAviso({ tipo: "erro", t: `${total - bad.length} de ${total} enviadas. ${bad.length} com falha — use “Imprimir só as pendentes” para tentar de novo só as que faltam (as que já saíram não repetem).` });
    } catch (e) { setAviso({ tipo: "erro", t: textoErro(e) }); }
    setProg(null); await carregar();
  }

  async function testar() {
    if (!cfg) return;
    setAviso(null);
    try { await imprimirTeste(cfg, comandaTeste({ impressora: cfg.printerName, quando: new Date(), larguraMm: cfg.paperWidthMm })); setAviso({ tipo: "ok", t: "Teste enviado. Confira se saiu no papel, com acentos e corte." }); } catch (e) { setAviso({ tipo: "erro", t: textoErro(e) }); }
  }
  async function abrir(id: string) {
    if (aberta === id) return setAberta(null);
    setAberta(id); setLinhasAbertas(null);
    const r = await postar("/api/encomendas/impressao", { ids: [id] });
    if (r.ok && r.dados.itens[0]) setLinhasAbertas(r.dados.itens[0].linhas);
  }

  const todos = (itens ?? []).map((i) => i.id);
  const pendentes = (itens ?? []).filter((i) => i.impressao.status !== "IMPRESSA").map((i) => i.id);
  const cancelamentoSemItens = itens && itens.length === 0;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Imprimir comandas</h1>
      </div>

      {cfg && !cfg.printerName && modo === "QZ" && <Alerta tipo="aviso" titulo="Impressora ainda não escolhida">A Administração escolhe a impressora em Configurações → Impressora. Enquanto isso, o sistema usa a impressora padrão do computador.</Alerta>}

      <Card className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Campo rotulo="Data da retirada"><input type="date" className={inputCls} value={data} onChange={(e) => e.target.value && setData(e.target.value)} /></Campo>
          <Btn onClick={() => setData(hojeIso())}>Hoje</Btn>
          <Btn onClick={() => setData(hojeIso(1))}>Amanhã</Btn>
        </div>
        <p className="text-sm text-gray-700">{itens ? `${itens.length} encomenda${itens.length === 1 ? "" : "s"} em ${brData(data)} (canceladas não entram)` : "Carregando…"} · <b>{cont.IMPRESSA}</b> impressas · <b>{cont.NAO_IMPRESSA}</b> não impressas{cont.ALTERADA > 0 && <> · <b className="text-amber-800">{cont.ALTERADA} alteradas</b></>}{cont.FALHA > 0 && <> · <b className="text-red-700">{cont.FALHA} com falha</b></>}</p>
        <div className="flex flex-wrap gap-2">
          <Btn variante="primario" disabled={ocupado || !cfg || todos.length === 0} onClick={() => { if (cont.IMPRESSA > 0 && !window.confirm(`${cont.IMPRESSA} já foram impressas. Imprimir todas de novo mesmo assim?`)) return; void executar(todos, { rotulo: "Todas do dia" }); }}>Imprimir todas do dia</Btn>
          <Btn disabled={ocupado || !cfg || pendentes.length === 0} onClick={() => executar(pendentes, { soPendentes: true, rotulo: "Pendentes" })}>Imprimir só as pendentes ({pendentes.length})</Btn>
          <Btn disabled={ocupado || !cfg || sel.size === 0} onClick={() => executar(todos.filter((i) => sel.has(i)), { rotulo: "Selecionadas" })}>Imprimir selecionadas ({sel.size})</Btn>
          <Btn variante="fantasma" disabled={ocupado || !cfg} onClick={testar}>Teste de impressão</Btn>
        </div>
        <p className="text-xs text-gray-500">As comandas saem em ordem de horário de retirada, uma por vez, cada uma cortada separada, sem pedir confirmação entre elas.</p>
        {prog && <div role="status" className="rounded-lg bg-[#651D35]/5 p-3 text-sm font-semibold text-[#651D35]">Imprimindo {prog.feitas} de {prog.total}… não feche esta tela.<div className="mt-2 h-2 overflow-hidden rounded bg-white"><div className="h-full bg-[#651D35] transition-all" style={{ width: `${(prog.feitas / Math.max(1, prog.total)) * 100}%` }} /></div></div>}
        {aviso && <Alerta tipo={aviso.tipo}>{aviso.t}</Alerta>}
        {falhas.length > 0 && <ul className="space-y-1 text-sm text-red-700">{falhas.map((f) => <li key={f.id}>nº {f.number}: {f.erro}</li>)}</ul>}
      </Card>

      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {!itens && !erro && <Carregando />}
      {cancelamentoSemItens && <Alerta tipo="info">Nenhuma encomenda marcada para {brData(data)}.</Alerta>}

      <div className="space-y-2">
        {(itens ?? []).map((i) => (
          <Card key={i.id} className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <input type="checkbox" className="h-5 w-5" aria-label={`Selecionar encomenda ${i.number}`} checked={sel.has(i.id)} onChange={(e) => setSel((s) => { const n = new Set(s); e.target.checked ? n.add(i.id) : n.delete(i.id); return n; })} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm"><b>{hora(i.pickupMin)}</b> · nº {i.number} · {i.customerName ?? "Cliente sem nome"} · {R$(i.totalCents)}</p>
                <p className="text-xs text-gray-600">{i.impressao.ultima ? `${i.impressao.status === "FALHA" ? "Tentativa" : "Impressa"} em ${quando(i.impressao.ultima.em)} por ${i.impressao.ultima.por}${i.impressao.vezes > 1 ? ` (${i.impressao.vezes} vezes)` : ""}` : "Nunca impressa"}{i.impressao.status === "FALHA" && i.impressao.ultima?.erro ? ` — ${i.impressao.ultima.erro}` : ""}</p>
              </div>
              <SeloImpressao r={i.impressao} />
              <Btn tamanho="normal" disabled={ocupado || !cfg} onClick={() => { if (i.impressao.status === "IMPRESSA" && !window.confirm("Essa comanda já foi impressa. Reimprimir?")) return; void executar([i.id], { rotulo: `Nº ${i.number}` }); }}>{i.impressao.status === "NAO_IMPRESSA" ? "Imprimir" : "Reimprimir"}</Btn>
              <Btn variante="fantasma" onClick={() => abrir(i.id)}>{aberta === i.id ? "Fechar" : "Ver"}</Btn>
            </div>
            {aberta === i.id && (linhasAbertas ? <Previa linhas={linhasAbertas} /> : <Carregando />)}
          </Card>
        ))}
      </div>

      <details className="rounded-xl border border-[#E5E7EB] bg-white p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Opções deste computador</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Campo rotulo="Como imprimir" dica="“Direta” usa o QZ Tray (sem janela, com corte). “Navegador” abre a janela de impressão do Windows.">
            <select className={inputCls} value={modo} onChange={(e) => { const m = e.target.value as ModoImpressao; setModo(m); gravarModo(m); }}><option value="QZ">Direta (QZ Tray) — recomendado</option><option value="NAVEGADOR">Pelo navegador (plano B)</option></select>
          </Campo>
          <Campo rotulo="Acentuação da impressora" dica="Se letras como ç ou ã saírem trocadas no teste, mude aqui.">
            <select className={inputCls} value={charset} onChange={(e) => { const c = e.target.value as Charset; setCharset(c); gravarCharset(c); }}><option value="cp860">Português (CP860) — padrão</option><option value="cp850">Europa (CP850)</option><option value="ascii">Sem acentos</option></select>
          </Campo>
        </div>
      </details>
    </div>
  );
}

export function ConfigImpressoraAdmin() {
  const [c, setC] = useState<(ConfigImpressora & { podeConfigurar?: boolean }) | null>(null);
  const [lista, setLista] = useState<string[] | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { chamar("/api/encomendas/impressora").then((r) => (r.ok ? setC(r.dados) : setMsg({ tipo: "erro", t: r.erro ?? "Erro" }))); }, []);
  if (!c) return msg ? <Alerta tipo="erro">{msg.t}</Alerta> : <Carregando />;

  async function buscar() {
    setMsg(null); setBusy(true);
    try { await conectarQz(); setLista(await listarImpressoras()); setMsg({ tipo: "info", t: "Impressoras encontradas neste computador. Escolha a da loja." }); } catch (e) { setMsg({ tipo: "erro", t: textoErro(e) }); }
    setBusy(false);
  }
  async function salvar() {
    setBusy(true); setMsg(null);
    const r = await chamar("/api/encomendas/impressora", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) });
    setBusy(false);
    if (r.ok) { setC(r.dados); setMsg({ tipo: "ok", t: "Configuração da impressora salva." }); } else setMsg({ tipo: "erro", t: r.erro ?? "Não foi possível salvar." });
  }
  async function testar() {
    setMsg(null);
    try { await imprimirTeste(c!, comandaTeste({ impressora: c!.printerName, quando: new Date(), larguraMm: c!.paperWidthMm })); setMsg({ tipo: "ok", t: "Teste enviado. Confira o papel (acentos, negrito e corte)." }); } catch (e) { setMsg({ tipo: "erro", t: textoErro(e) }); }
  }
  const set = (p: Partial<ConfigImpressora>) => setC({ ...c, ...p });

  return (
    <div className="space-y-4">
      <Alerta tipo="info" titulo="Impressora térmica da loja">Escolha aqui a impressora (Elgin Bematech i9 Full). Só a Administração muda isso; os atendentes apenas imprimem e reimprimem comandas. Precisa do QZ Tray aberto neste computador.</Alerta>
      <Card className="space-y-3">
        <Campo rotulo="Impressora" dica={`Escolhida hoje: ${c.printerName ?? "nenhuma (usa a padrão do Windows)"}`}>
          <div className="flex flex-wrap gap-2">
            {lista ? (
              <select className={cx(inputCls, "flex-1")} value={c.printerName ?? ""} onChange={(e) => set({ printerName: e.target.value || null })}><option value="">Impressora padrão do Windows</option>{lista.map((n) => <option key={n} value={n}>{n}</option>)}</select>
            ) : (
              <input className={cx(inputCls, "flex-1")} value={c.printerName ?? ""} onChange={(e) => set({ printerName: e.target.value || null })} placeholder="Nome exato da impressora no Windows" />
            )}
            <Btn onClick={buscar} disabled={busy}>Buscar impressoras</Btn>
          </div>
        </Campo>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo rotulo="Tipo de conexão"><select className={inputCls} value={c.connection} onChange={(e) => set({ connection: e.target.value as any })}><option value="USB">USB</option><option value="ETHERNET">Rede (Ethernet)</option></select></Campo>
          <Campo rotulo="Largura do papel"><select className={inputCls} value={c.paperWidthMm} onChange={(e) => set({ paperWidthMm: Number(e.target.value) })}><option value={80}>80 mm</option><option value={58}>58 mm</option></select></Campo>
        </div>
        <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5" checked={c.autoCut} onChange={(e) => set({ autoCut: e.target.checked })} /> Corte automático ao final de cada comanda</label>
        <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5" checked={c.autoPrintOnCreate} onChange={(e) => set({ autoPrintOnCreate: e.target.checked })} /> Imprimir a comanda automaticamente ao registrar uma encomenda</label>
        <div className="flex flex-wrap gap-2">
          <Btn variante="primario" onClick={salvar} disabled={busy}>Salvar</Btn>
          <Btn onClick={testar}>Teste de impressão</Btn>
        </div>
        {msg && <Alerta tipo={msg.tipo}>{msg.t}</Alerta>}
      </Card>
    </div>
  );
}
