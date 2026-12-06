"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Catalogo, EntradaItem } from "@/lib/enc-preco";
import { ajustarHorario, proximasDatasLivres, type ConfigRegras } from "@/lib/enc-regras";
import { dataDeIso, isoDe } from "@/lib/enc-tempo";
import { Alerta, Btn, BotaoCopiar, Campo, Card, Carregando, R$, ROTULO_ATENDIMENTO, ROTULO_REGRA, Selo, brData, chamar, cx, hora, hojeIso, inputCls, postar, telBonito } from "@/components/enc/ui";
import { ItensEditor, ResumoOrcamento, useOrcamento } from "@/components/enc/ItensEditor";
import { HorarioSelect } from "@/components/enc/HorarioSelect";
import { imprimirPorIds } from "@/components/enc/Impressao";

type Violacao = { regra: string; mensagem: string };
type Candidata = { id: string; number: number; customerName: string | null; pickupDate: string | null; totalCents: number; serviceStatus: string; motivos: string[] };
type Rascunho = { nome: string | null; telefone: string | null; dataIso: string | null; anoAssumido: boolean; minutos: number | null; modalidade: "RETIRADA" | "ENTREGA"; itens: EntradaItem[]; observacoes: string | null; valorInformadoCents: number | null; faltando: string[]; avisos: string[] };
type Analise = { rascunho: Rascunho; ia: { status: string; erro: string | null; bruto: unknown }; divergenciaDePreco: boolean; duplicidades: Candidata[] };

const tel = (v: string) => v.replace(/\D/g, "");
const DIA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const paraCents = (v: string) => { const t = v.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."); return t ? Math.round(Number(t) * 100) : NaN; };

export function NovaEncomenda() {
  const router = useRouter();
  const [cat, setCat] = useState<{ catalogo: Catalogo; regras: ConfigRegras; janela: string; nivel: string; especial?: boolean } | null>(null);
  const [atendente, setAtendente] = useState("");
  const [texto, setTexto] = useState("");
  const [obs, setObs] = useState("");
  const [analisando, setAnalisando] = useState(false);
  const [analise, setAnalise] = useState<Analise | null>(null);
  const [modo, setModo] = useState<"inicio" | "editar">("inicio");
  const [nome, setNome] = useState("");
  const [fone, setFone] = useState("");
  const [dataIso, setDataIso] = useState<string | null>(null);
  const [minutosPedido, setMinutosPedido] = useState<number | null>(null);
  const [modalidade, setModalidade] = useState<"RETIRADA" | "ENTREGA">("RETIRADA");
  const [itens, setItens] = useState<EntradaItem[]>([]);
  const [valorInformado, setValorInformado] = useState("");
  const [pagou, setPagou] = useState(false);
  const [valorPago, setValorPago] = useState("");
  const [forma, setForma] = useState<"PIX" | "CARTAO" | "DINHEIRO">("PIX");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [pedirAut, setPedirAut] = useState(false);
  const [justAut, setJustAut] = useState("");
  const [tipoEsp, setTipoEsp] = useState<"" | "PATROCINIO" | "PARCERIA" | "PAGO_DIRETO_DONA">("");
  const [valorEsp, setValorEsp] = useState("");
  const [embalagem, setEmbalagem] = useState("");
  const [entregue, setEntregue] = useState(false);
  const [quemEntregou, setQuemEntregou] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [dups, setDups] = useState<Candidata[] | null>(null);
  const [tentou, setTentou] = useState(false);
  const topo = useRef<HTMLDivElement>(null);
  const dataRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    chamar("/api/encomendas/catalogo").then((r) => (r.ok ? setCat(r.dados) : setErro(r.erro)));
    try { const guardado = sessionStorage.getItem("enc:itens-rascunho"); if (guardado) { setItens(JSON.parse(guardado)); sessionStorage.removeItem("enc:itens-rascunho"); } } catch { /* ignora */ }
  }, []);

  // Horário fora da janela vira o limite mais próximo (ex.: 11h → 12h). O atendente é avisado e avisa o cliente.
  const dona = !!cat?.especial;
  const ajuste = useMemo(() => (cat && dataIso && !dona ? ajustarHorario(cat.regras, dataDeIso(dataIso), minutosPedido) : { minutos: minutosPedido, ajustado: false, de: null as number | null }), [cat, dataIso, minutosPedido, dona]);
  const minutos = ajuste.minutos;

  const orc = useOrcamento(itens, dataIso, minutos);
  const violacoes: Violacao[] = orc?.violacoes ?? [];
  const bloqueada = violacoes.find((v) => v.regra === "DATA_BLOQUEADA");
  const travaData = !!bloqueada && cat?.nivel !== "ADMIN" && !dona;
  const espCents = tipoEsp === "PAGO_DIRETO_DONA" && valorEsp.trim() ? paraCents(valorEsp) : null;
  const valorCents = valorInformado.trim() ? paraCents(valorInformado) : null;
  const divergente = valorCents !== null && Number.isFinite(valorCents) && orc && orc.totalCents > 0 && valorCents !== orc.totalCents;
  const pagoCents = pagou ? paraCents(valorPago) : null;
  const total = orc?.totalCents ?? 0;
  const entradaCents = orc?.entradaCents ?? 0;

  // próximas datas aceitas pela loja (domingo, datas bloqueadas e antecedência já respeitados)
  const sugestoes = useMemo(() => {
    if (!cat) return [];
    const hoje = dataDeIso(hojeIso());
    return proximasDatasLivres(cat.regras, hoje, 4, dataIso && bloqueada ? dataDeIso(dataIso) : undefined).map((d) => ({ iso: isoDe(d), rot: `${isoDe(d).split("-").reverse().slice(0, 2).join("/")} (${DIA[d.getUTCDay()]})` }));
  }, [cat, dataIso, bloqueada]);

  const faltando = useMemo(() => {
    const f: string[] = [];
    if (atendente.trim().length < 2) f.push("Nome do atendente");
    if (!nome.trim()) f.push("Nome completo");
    if (!tipoEsp && tel(fone).length < 10) f.push("Telefone/WhatsApp com DDD");
    if (!dataIso) f.push("Data da retirada");
    if (minutos === null) f.push("Horário da retirada");
    if (itens.length === 0) f.push("Produtos");
    if (orc && orc.erros.length) f.push("Corrigir os erros do pedido");
    if (!tipoEsp && pagou && !(pagoCents && pagoCents > 0)) f.push("Valor que o cliente pagou");
    if (tipoEsp && entregue && quemEntregou.trim().length < 2) f.push("Quem entregou (para dar baixa)");
    return f;
  }, [atendente, nome, fone, dataIso, minutos, itens, orc, pagou, pagoCents, tipoEsp, entregue, quemEntregou]);

  async function analisar() {
    setErro(null);
    if (atendente.trim().length < 2) { setTentou(true); return setErro("Escreva o nome do atendente que pegou a encomenda antes de continuar."); }
    setAnalisando(true);
    const r = await postar("/api/encomendas/analisar", { texto });
    setAnalisando(false);
    if (!r.ok) return setErro(r.erro);
    const a: Analise = r.dados;
    setAnalise(a);
    const q = a.rascunho;
    setNome(q.nome ?? ""); setFone(q.telefone ? telBonito(q.telefone) : ""); setDataIso(q.dataIso); setMinutosPedido(q.minutos); setModalidade(q.modalidade); setItens(q.itens);
    setValorInformado(q.valorInformadoCents !== null ? (q.valorInformadoCents / 100).toFixed(2).replace(".", ",") : "");
    if (q.observacoes) setObs((o) => (o ? `${o}\n${q.observacoes}` : q.observacoes!));
    setDups(a.duplicidades.length ? a.duplicidades : null);
    setModo("editar");
  }

  function manual() {
    setErro(null);
    if (atendente.trim().length < 2) { setTentou(true); return setErro("Escreva o nome do atendente que pegou a encomenda antes de continuar."); }
    setAnalise(null); setModo("editar");
  }

  function alterarData() {
    setDataIso(null);
    setTimeout(() => { dataRef.current?.focus(); try { dataRef.current?.showPicker?.(); } catch { /* ignora */ } }, 50);
  }

  async function salvar(opcoes: { rascunho: boolean; ignorarDuplicidade?: boolean }) {
    setErro(null); setTentou(true);
    if (atendente.trim().length < 2) return setErro("Escreva o nome do atendente que pegou a encomenda.");
    if (travaData) return setErro(`${bloqueada!.mensagem} Use “Alterar data”.`);
    if (!opcoes.rascunho && faltando.length) return setErro(`Faltam dados para cadastrar: ${faltando.join(", ")}. Se quiser guardar assim mesmo, use “Salvar pré-encomenda”.`);
    if (!tipoEsp && pagou && !(pagoCents && pagoCents > 0)) return setErro("Informe o valor que o cliente pagou (ou marque que ele ainda não pagou).");
    if (pedirAut && !justAut.trim()) return setErro("Explique o motivo do pedido de autorização.");
    setSalvando(true);
    const r = await postar("/api/encomendas", {
      attendantName: atendente.trim(), itens, customerName: nome || null, phone: fone || null, dataIso, horario: minutosPedido, modality: modalidade, notes: obs || null,
      originalForm: texto || null, aiExtraction: analise?.ia?.bruto ?? undefined, aiStatus: analise?.ia?.status ?? null, informedTotalCents: valorCents !== null && Number.isFinite(valorCents) ? valorCents : null,
      ignorarDuplicidade: opcoes.ignorarDuplicidade, forcarRascunho: opcoes.rascunho,
      embalagem: embalagem.trim() || null,
      ...(dona && tipoEsp ? { especial: tipoEsp, especialPagoCents: tipoEsp === "PAGO_DIRETO_DONA" && espCents !== null && Number.isFinite(espCents) ? espCents : null, darBaixa: entregue ? quemEntregou.trim() : null } : {}),
    });
    if (r.status === 409 && r.dados?.error === "DUPLICIDADE") { setSalvando(false); setDups(r.dados.candidatas); topo.current?.scrollIntoView({ behavior: "smooth" }); return; }
    if (!r.ok) { setSalvando(false); return setErro(r.erro); }
    const id: string = r.dados.id;
    const avisos: string[] = [];
    if (pedirAut) for (const v of violacoes) { const a = await postar(`/api/encomendas/${id}/acao`, { acao: "autorizacao", rule: v.regra, justification: justAut.trim() }); if (!a.ok) avisos.push(a.erro ?? "Pedido de autorização não enviado."); }
    if (!tipoEsp && pagou && pagoCents && pagoCents > 0) {
      if (arquivo && forma !== "DINHEIRO") {
        const fd = new FormData(); fd.set("file", arquivo); fd.set("orderId", id); fd.set("valor", valorPago); fd.set("method", forma);
        const c = await chamar(`/api/encomendas/comprovantes`, { method: "POST", body: fd });
        if (!c.ok) avisos.push(`Encomenda cadastrada, mas o comprovante não foi anexado: ${c.erro}`);
      } else {
        const c = await postar(`/api/encomendas/${id}/acao`, { acao: "pagamento", method: forma, amountCents: pagoCents });
        if (!c.ok) avisos.push(`Encomenda cadastrada, mas o pagamento não foi registrado: ${c.erro}`);
      }
    }
    // impressão automática da comanda (se a Administração ligou); se falhar, a encomenda já está salva e a tela dela mostra "Falha na impressão"
    if (!opcoes.rascunho) {
      try {
        const ci = await chamar("/api/encomendas/impressora");
        if (ci.ok && ci.dados.autoPrintOnCreate) await imprimirPorIds({ ids: [id], cfg: ci.dados });
      } catch { /* o aviso fica na tela da encomenda */ }
    }
    setSalvando(false);
    if (avisos.length) { setErro(avisos.join(" ")); setTimeout(() => router.push(`/encomendas/${id}?novo=1`), 3000); return; }
    router.push(`/encomendas/${id}?novo=1`);
  }

  if (!cat) return erro ? <Alerta tipo="erro">{erro}</Alerta> : <Carregando />;
  const nomeAt = atendente.trim();
  const msgHorario = ajuste.ajustado ? `Olá! As retiradas de encomendas são realizadas ${cat.janela}. Ajustamos o horário da sua encomenda para ${hora(ajuste.minutos)}. Tudo bem para você? 🍪` : "";

  return (
    <div className="mx-auto max-w-3xl space-y-4" ref={topo}>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Registrar encomenda</h1>
        <Link href="/encomendas" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#651D35]">Cancelar</Link>
      </div>
      <Alerta tipo="info" titulo="Registre assim que o cliente pedir — mesmo sem pagamento">A encomenda entra no calendário na hora. Se ainda não foi paga, ela fica “aguardando pagamento” e o sistema lembra de cobrar. Depois de salvar você avisa o cliente e a produção.</Alerta>

      <Card className="space-y-3">
        <Campo rotulo="Nome do atendente que pegou a encomenda (obrigatório)" erro={tentou && atendente.trim().length < 2} dica="Escreva o seu nome. Ele fica registrado na encomenda e vai nas mensagens.">
          <input className={cx(inputCls, tentou && atendente.trim().length < 2 && "border-red-400")} value={atendente} onChange={(e) => setAtendente(e.target.value)} maxLength={80} autoComplete="off" placeholder="Ex.: Leandra" aria-required />
        </Campo>
        {modo === "inicio" && (
          <>
            <Campo rotulo="Cole aqui o formulário que o cliente enviou pelo WhatsApp" dica="Pode colar o texto do jeito que chegou. Eu leio e mostro tudo para você conferir antes de salvar.">
              <textarea className={cx(inputCls, "min-h-[160px] py-2")} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nome: …&#10;Telefone: …&#10;Data: …" />
            </Campo>
            <Campo rotulo="Observações do atendimento (opcional)">
              <textarea className={cx(inputCls, "min-h-[64px] py-2")} value={obs} onChange={(e) => setObs(e.target.value)} />
            </Campo>
            {itens.length > 0 && <Alerta tipo="ok">Os produtos da calculadora foram trazidos. Escolha “Preencher manualmente” para completar os dados do cliente.</Alerta>}
            <div className="flex flex-wrap gap-2">
              <Btn variante="primario" onClick={analisar} disabled={analisando || texto.trim().length < 5}>{analisando ? "Analisando…" : "Analisar formulário"}</Btn>
              <Btn onClick={manual}>Preencher manualmente</Btn>
              <Link href="/encomendas/cardapio" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#651D35] underline">Ver formulários e cardápio para enviar ao cliente</Link>
            </div>
          </>
        )}
        {erro && modo === "inicio" && <Alerta tipo="erro">{erro}</Alerta>}
      </Card>

      {modo === "editar" && (
        <>
          {analise && (
            <Alerta tipo={analise.ia.status === "OK" ? "ok" : "info"} titulo="Formulário analisado">
              Confira cada campo abaixo — nada é salvo até você clicar em salvar.
              {analise.ia.status !== "OK" && analise.ia.status !== "REGRAS" && <span className="block">A leitura automática com IA não ficou disponível; usei a leitura por regras. Preencha o que faltar.</span>}
              {analise.rascunho.avisos.map((a, i) => <span key={i} className="block">• {a}</span>)}
            </Alerta>
          )}
          {analise && analise.rascunho.faltando.length > 0 && <Alerta tipo="aviso" titulo="Não consegui ler estes campos">{analise.rascunho.faltando.join(" · ")}. Preencha abaixo ou salve como pré-encomenda e complete depois.</Alerta>}

          {dups && dups.length > 0 && (
            <Alerta tipo="aviso" titulo="Possível encomenda duplicada" acoes={<Btn onClick={() => { setDups(null); salvar({ rascunho: false, ignorarDuplicidade: true }); }}>É outra encomenda — cadastrar mesmo assim</Btn>}>
              <ul className="space-y-2">
                {dups.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <b>nº {d.number}</b> {d.customerName} · {brData(d.pickupDate)} · {R$(d.totalCents)} <Selo tom={ROTULO_ATENDIMENTO[d.serviceStatus]?.[1] ?? "cinza"}>{ROTULO_ATENDIMENTO[d.serviceStatus]?.[0] ?? d.serviceStatus}</Selo>
                    <span className="text-xs text-gray-600">({d.motivos.join(", ")})</span>
                    <Link className="font-semibold text-[#651D35] underline" href={`/encomendas/${d.id}`} target="_blank">Abrir essa encomenda</Link>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs">Nada é mesclado sozinho. Abra a existente para conferir; se for outra, cadastre mesmo assim.</p>
            </Alerta>
          )}

          <Card className="space-y-3">
            <h2 className="font-semibold">Cliente e retirada</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo rotulo="Nome completo" erro={tentou && !nome.trim()}><input className={cx(inputCls, tentou && !nome.trim() && "border-red-400")} value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
              <Campo rotulo={tipoEsp ? "Telefone/WhatsApp (opcional)" : "Telefone/WhatsApp"} erro={tentou && !tipoEsp && tel(fone).length < 10}><input className={cx(inputCls, tentou && !tipoEsp && tel(fone).length < 10 && "border-red-400")} inputMode="tel" placeholder="(85) 99999-9999" value={fone} onChange={(e) => setFone(e.target.value)} /></Campo>
              <Campo rotulo="Data da retirada" erro={tentou && !dataIso}><input ref={dataRef} type="date" className={cx(inputCls, ((tentou && !dataIso) || bloqueada) && "border-red-400")} min={dona ? undefined : hojeIso()} value={dataIso ?? ""} onChange={(e) => setDataIso(e.target.value || null)} /></Campo>
              <Campo rotulo="Horário da retirada" erro={tentou && minutos === null}><HorarioSelect regras={cat.regras} dataIso={dataIso} valor={minutos} onChange={setMinutosPedido} erro={tentou && minutos === null} /></Campo>
              <Campo rotulo="Retirada ou entrega">
                <select className={inputCls} value={modalidade} onChange={(e) => setModalidade(e.target.value as any)}><option value="RETIRADA">Retirada na loja</option><option value="ENTREGA">Entrega (exceção — precisa de autorização)</option></select>
              </Campo>
              <Campo rotulo="Valor informado pelo cliente (opcional)" dica="Só para conferir. O valor oficial vem sempre do cardápio.">
                <input className={inputCls} inputMode="decimal" placeholder="0,00" value={valorInformado} onChange={(e) => setValorInformado(e.target.value)} />
              </Campo>
            </div>
            <p className="text-xs text-gray-500">Retiradas: {cat.janela}. Encomendas a partir de {cat.regras.minLeadDays} dia{cat.regras.minLeadDays === 1 ? "" : "s"} de antecedência.</p>
          </Card>

          {ajuste.ajustado && (
            <Alerta tipo="aviso" titulo={`Horário ajustado para ${hora(ajuste.minutos)}`} acoes={<BotaoCopiar rotulo="Copiar mensagem para o cliente" texto={msgHorario} />}>
              O cliente pediu {hora(ajuste.de)}, mas as retiradas são {cat.janela}. Coloquei {hora(ajuste.minutos)}. <b>Avise o cliente</b>: depois de salvar, a mensagem de registro já leva esse aviso.
            </Alerta>
          )}

          {bloqueada && !dona && (
            <Alerta tipo="erro" titulo="Data bloqueada" acoes={<Btn variante="primario" onClick={alterarData}>Alterar data</Btn>}>
              {bloqueada.mensagem}
              {travaData && " Não é possível registrar encomenda nessa data."}
              <span className="mt-2 block text-xs text-gray-700">Regras para a nova data: de segunda a sábado, a partir de {cat.regras.minLeadDays} dia{cat.regras.minLeadDays === 1 ? "" : "s"} de hoje e fora das datas bloqueadas.</span>
              {sugestoes.length > 0 && <span className="mt-2 flex flex-wrap items-center gap-2 text-sm">Próximas datas livres: {sugestoes.map((s) => <button key={s.iso} type="button" className="min-h-[44px] rounded-lg border border-[#E5E7EB] bg-white px-3 font-semibold text-[#651D35]" onClick={() => setDataIso(s.iso)}>{s.rot}</button>)}</span>}
              <BotaoCopiar rotulo="Copiar mensagem para o cliente" texto={`Olá! ${bloqueada.mensagem} Podemos agendar a sua encomenda para outra data? 🍪`} />
            </Alerta>
          )}

          {!dona && violacoes.filter((v) => v.regra !== "DATA_BLOQUEADA").length > 0 && (
            <Alerta tipo="aviso" titulo="Precisa de atenção">
              <ul className="space-y-3">
                {violacoes.filter((v) => v.regra !== "DATA_BLOQUEADA").map((v, i) => (
                  <li key={i} className="space-y-2">
                    <p className="text-sm"><b>{ROTULO_REGRA[v.regra] ?? v.regra}:</b> {v.mensagem}</p>
                    <div className="flex flex-wrap gap-2">
                      {(v.regra === "ANTECEDENCIA" || v.regra === "DOMINGO") && <Btn onClick={alterarData}>Alterar data</Btn>}
                      <BotaoCopiar rotulo="Copiar mensagem para informar o cliente" texto={`Olá! ${v.mensagem} Qual opção fica melhor para você? 🍪`} />
                      {i === 0 && <Btn onClick={() => setPedirAut(!pedirAut)}>{pedirAut ? "Não pedir autorização" : "Solicitar autorização administrativa excepcional"}</Btn>}
                    </div>
                    {(v.regra === "ANTECEDENCIA" || v.regra === "DOMINGO") && sugestoes.length > 0 && <p className="flex flex-wrap items-center gap-2 text-sm">Próximas datas livres: {sugestoes.map((s) => <button key={s.iso} type="button" className="min-h-[44px] rounded-lg border border-[#E5E7EB] bg-white px-3 font-semibold text-[#651D35]" onClick={() => setDataIso(s.iso)}>{s.rot}</button>)}</p>}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs">A encomenda pode ser salva, mas só será confirmada depois que a Administração autorizar (ou a data for corrigida).</p>
              {pedirAut && <Campo rotulo="Motivo do pedido de autorização"><textarea className={cx(inputCls, "min-h-[64px] py-2")} value={justAut} onChange={(e) => setJustAut(e.target.value)} /></Campo>}
            </Alerta>
          )}

          {dona && (
            <Card className="space-y-3">
              <h2 className="font-semibold">Tipo da encomenda (só a dona vê)</h2>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Tipo da encomenda">
                {([["", "Venda normal", "O cliente paga como de costume."], ["PATROCINIO", "Patrocínio", "Eu patrocino: fica como paga, sem cobrança."], ["PARCERIA", "Parceria da loja", "Parceria combinada: fica como paga, sem cobrança."], ["PAGO_DIRETO_DONA", "Cliente pagou direto para mim", "O pagamento foi feito à dona, fora do caixa."]] as const).map(([v, t, d]) => (
                  <button key={v} type="button" role="radio" aria-checked={tipoEsp === v} onClick={() => setTipoEsp(v)} className={cx("min-h-[64px] rounded-xl border px-3 py-2 text-left text-sm", tipoEsp === v ? "border-[#651D35] bg-[#651D35]/5 text-[#651D35]" : "border-[#E5E7EB] bg-white")}><b className="block">{t}</b><span className="text-xs font-normal text-gray-600">{d}</span></button>
                ))}
              </div>
              <p className="text-xs text-gray-600">Como dona, você escolhe qualquer data e horário, inclusive dias que já passaram ou bloqueados, e pode incluir um <b>item personalizado</b> (ex.: cookie sem recheio ou diferente) na lista de produtos.</p>
            </Card>
          )}

          <Card className="space-y-3">
            <h2 className="font-semibold">Produtos</h2>
            <ItensEditor catalogo={cat.catalogo} itens={itens} onChange={setItens} erroEm={tentou && itens.length === 0} podeEspecial={dona} />
          </Card>

          <Card className="space-y-2">
            <h2 className="font-semibold">Valor calculado pelo cardápio</h2>
            <ResumoOrcamento o={orc} />
            {divergente && <Alerta tipo="aviso" titulo="Valor diferente do informado">O cliente informou {R$(valorCents)}, mas o cardápio calcula {R$(orc!.totalCents)}. O sistema usa o valor do cardápio; mudar isso exige autorização da Administração.</Alerta>}
          </Card>

          {tipoEsp ? (
            <Card className="space-y-3">
              <h2 className="font-semibold">Pagamento e entrega</h2>
              {tipoEsp === "PAGO_DIRETO_DONA" ? (
                <div className="space-y-2">
                  <Campo rotulo="Quanto o cliente pagou direto para a dona (R$)" dica="Deixe em branco se pagou o valor total.">
                    <input className={inputCls} inputMode="decimal" placeholder={total > 0 ? (total / 100).toFixed(2).replace(".", ",") : "0,00"} value={valorEsp} onChange={(e) => setValorEsp(e.target.value)} />
                  </Campo>
                  {total > 0 && <p className="text-sm text-gray-700">Total {R$(total)}{espCents !== null && Number.isFinite(espCents) && espCents < total ? <> · falta cobrar <b>{R$(total - espCents)}</b></> : " · quitado"}.</p>}
                </div>
              ) : (
                <p className="text-sm text-gray-700">{tipoEsp === "PATROCINIO" ? "Patrocínio" : "Parceria da loja"}: a encomenda é registrada como <b>paga</b> (sem valor a cobrar) e fica identificada na comanda e nos relatórios.</p>
              )}
              <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={entregue} onChange={(e) => setEntregue(e.target.checked)} className="h-5 w-5" /> Já foi entregue — dar baixa agora</label>
              {entregue && <Campo rotulo="Quem entregou / retirou" erro={tentou && quemEntregou.trim().length < 2}><input className={inputCls} value={quemEntregou} onChange={(e) => setQuemEntregou(e.target.value)} maxLength={80} placeholder="Ex.: Amanda" /></Campo>}
            </Card>
          ) : (
          <Card className="space-y-3">
            <h2 className="font-semibold">Pagamento</h2>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="O cliente já pagou?">
              <button type="button" role="radio" aria-checked={!pagou} onClick={() => setPagou(false)} className={cx("min-h-[56px] rounded-xl border px-3 text-sm font-semibold", !pagou ? "border-[#651D35] bg-[#651D35]/5 text-[#651D35]" : "border-[#E5E7EB] bg-white")}>Cliente ainda não pagou</button>
              <button type="button" role="radio" aria-checked={pagou} onClick={() => setPagou(true)} className={cx("min-h-[56px] rounded-xl border px-3 text-sm font-semibold", pagou ? "border-[#651D35] bg-[#651D35]/5 text-[#651D35]" : "border-[#E5E7EB] bg-white")}>Cliente já pagou</button>
            </div>
            {!pagou ? (
              <p className="text-sm text-gray-700">Vai ficar <b>aguardando pagamento</b> e aparecer nas pendências até pagar. Depois de salvar, você envia a cobrança: entrada mínima de {cat.regras.depositPercent}% {total > 0 && <b>({R$(entradaCents)})</b>} ou o valor total {total > 0 && <b>({R$(total)})</b>}, como o cliente preferir.</p>
            ) : (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Campo rotulo="Valor que o cliente pagou (R$)" erro={tentou && !(pagoCents && pagoCents > 0)}><input className={cx(inputCls, tentou && !(pagoCents && pagoCents > 0) && "border-red-400")} inputMode="decimal" placeholder="0,00" value={valorPago} onChange={(e) => setValorPago(e.target.value)} /></Campo>
                  <Campo rotulo="Forma de pagamento"><select className={inputCls} value={forma} onChange={(e) => setForma(e.target.value as any)}><option value="PIX">Pix</option><option value="CARTAO">Cartão</option><option value="DINHEIRO">Dinheiro</option></select></Campo>
                </div>
                {total > 0 && pagoCents !== null && Number.isFinite(pagoCents) && pagoCents > 0 && (
                  <p className="text-sm text-gray-700">{pagoCents >= total ? "Cobre o valor total." : pagoCents >= entradaCents ? `Cobre a entrada; restam ${R$(total - pagoCents)} para a retirada.` : `Não cobre a entrada mínima (${R$(entradaCents)}): faltam ${R$(entradaCents - pagoCents)}.`}</p>
                )}
                {forma !== "DINHEIRO" && (
                  <Campo rotulo="Comprovante (opcional)" dica="Anexe a foto, o print ou o PDF. Fica guardado; o pagamento só é confirmado depois que a Administração ou o responsável conferir no banco.">
                    <input type="file" accept="image/*,application/pdf" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} className="block w-full text-sm" />
                  </Campo>
                )}
                {forma === "DINHEIRO" && <p className="text-xs text-gray-600">Dinheiro recebido no balcão é confirmado na hora.</p>}
              </div>
            )}
          </Card>
          )}

          <Card className="space-y-3">
            <Campo rotulo="Embalagem (opcional)" dica="Ex.: caixa kraft, sacolinha, fita vinho. Vai na comanda impressa."><input className={inputCls} value={embalagem} onChange={(e) => setEmbalagem(e.target.value)} maxLength={200} /></Campo>
            <Campo rotulo="Observações do atendimento (opcional)"><textarea className={cx(inputCls, "min-h-[64px] py-2")} value={obs} onChange={(e) => setObs(e.target.value)} /></Campo>
          </Card>

          {erro && <Alerta tipo="erro">{erro}</Alerta>}
          {tentou && faltando.length > 0 && <Alerta tipo="aviso" titulo="Ainda falta">{faltando.join(" · ")}</Alerta>}

          <div className="sticky bottom-16 z-10 flex flex-wrap gap-2 rounded-xl border border-[#E5E7EB] bg-white p-3 shadow-lg md:bottom-3">
            <Btn variante="primario" onClick={() => salvar({ rascunho: false })} disabled={salvando || travaData}>{salvando ? "Salvando…" : tipoEsp ? "Registrar encomenda" : pagou ? "Registrar encomenda e pagamento" : "Registrar encomenda"}</Btn>
            <Btn onClick={() => salvar({ rascunho: true })} disabled={salvando || travaData}>Salvar pré-encomenda</Btn>
            <Btn variante="fantasma" onClick={() => { setModo("inicio"); setAnalise(null); }} disabled={salvando}>Voltar ao formulário</Btn>
            {nomeAt && <span className="ml-auto self-center text-xs text-gray-500">Atendimento: {nomeAt}</span>}
          </div>
        </>
      )}
    </div>
  );
}
