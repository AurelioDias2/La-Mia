"use client";

import { useCallback, useEffect, useState } from "react";
import type { Catalogo, EntradaItem } from "@/lib/enc-preco";
import type { ConfigRegras } from "@/lib/enc-regras";
import { Alerta, BotaoCopiar, Btn, Campo, Card, Carregando, R$, ROTULO_ATENDIMENTO, ROTULO_FINAL, ROTULO_PAGAMENTO, ROTULO_PRODUCAO, ROTULO_REGRA, Selo, brData, chamar, cx, editar, hora, inputCls, postar, telBonito } from "@/components/enc/ui";
import { ConferirPagamento, ROTULO_ESTADO } from "@/components/enc/ConferirPagamento";
import { HorarioSelect } from "@/components/enc/HorarioSelect";
import { BlocoImpressao } from "@/components/enc/Impressao";
import { ItensEditor, ResumoOrcamento, useOrcamento } from "@/components/enc/ItensEditor";

type Detalhe = any;

const ROTULO_EVENTO: Record<string, string> = {
  CADASTRADA: "Cadastrada", ALTERADA: "Alterada", REMARCADA: "Remarcada (data/horário)", CONFIRMADA: "Confirmada", CANCELADA: "Cancelada", PRODUCAO: "Produção", FINALIZADA: "Retirada/entrega finalizada",
  AUTORIZACAO_PEDIDA: "Autorização solicitada", AUTORIZACAO_APROVADA: "Autorização aprovada", AUTORIZACAO_REJEITADA: "Autorização rejeitada", CONTATO: "Contato com o cliente",
  COMPROVANTE_RECEBIDO: "Comprovante recebido", COMPROVANTE_VINCULADO: "Comprovante vinculado", COMPROVANTE_EDITADO: "Comprovante corrigido", PAGAMENTO_REGISTRADO: "Pagamento registrado", PAGAMENTO_DINHEIRO: "Pagamento em dinheiro",
  PAGAMENTO_CONFIRMADO: "Pagamento confirmado no banco", PAGAMENTO_DIVERGENTE: "Pagamento marcado como divergente", PAGAMENTO_AGUARDANDO_BANCO: "Aguardando conferência do banco", PAGAMENTO_ANALISADO: "Comprovante analisado",
  COMANDA_IMPRESSA: "Comanda enviada para a impressora", COMANDA_FALHA_IMPRESSAO: "Falha ao imprimir a comanda", IMPORTACAO_NOTA: "Observação da importação", VALOR_MANTIDO: "Valor combinado mantido", PAGAMENTO_IMPORTADO: "Pagamento informado na importação", PAGAMENTO_ESPECIAL: "Pagamento especial (patrocínio/parceria/direto à dona)", AUTORIZACAO_AUTOMATICA: "Exceções autorizadas automaticamente (dona/Administração)",
  HORARIO_AJUSTADO: "Horário ajustado automaticamente", PAGAMENTO_REJEITADO: "Pagamento rejeitado", PAGAMENTO_EXCESSO: "Pagou a mais (revisar)", PAGAMENTO_VALOR_DIFERENTE: "Valor creditado diferente do informado", ESTORNO: "Estorno",
};

export function DetalheEncomenda({ id, onMudou, onFechar, novo }: { id: string; onMudou?: () => void; onFechar?: () => void; novo?: boolean }) {
  const [d, setD] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aba, setAba] = useState<"" | "editar" | "autorizar" | "cancelar" | "retirada" | "pagar" | "estorno">("");
  const [msg, setMsg] = useState<string | null>(null);
  const [motivoInicial, setMotivoInicial] = useState("");

  const carregar = useCallback(async () => {
    const r = await chamar(`/api/encomendas/${id}`);
    if (!r.ok) return setErro(r.erro);
    setD(r.dados); setErro(null);
  }, [id]);
  useEffect(() => { setD(null); setAba(""); void carregar(); }, [carregar]);
  const aposAcao = async () => { await carregar(); onMudou?.(); };

  async function acao(corpo: Record<string, unknown>, ok?: string) {
    setMsg(null);
    const r = await postar(`/api/encomendas/${id}/acao`, corpo);
    if (!r.ok) { setMsg(`⚠ ${r.erro}`); return false; }
    if (r.dados?.motivos?.length) setMsg(`⚠ ${r.dados.motivos.join(" ")}`);
    else if (ok) setMsg(`✓ ${ok}`);
    setAba(""); await aposAcao();
    return true;
  }

  if (erro) return <Alerta tipo="erro">{erro}</Alerta>;
  if (!d) return <Carregando />;
  const v = d.view;
  const nivel: string = d.nivel;
  const podeConferir = nivel === "ADMIN" || nivel === "RESPONSAVEL";
  const [rotAt, tomAt] = ROTULO_ATENDIMENTO[v.serviceStatus] ?? [v.serviceStatus, "cinza"];
  const [rotPg, tomPg] = ROTULO_PAGAMENTO[v.fin.situacao] ?? [v.fin.situacao, "cinza"];
  const cancelada = v.serviceStatus === "CANCELADA";
  const finalizada = v.fulfillmentStatus === "RETIRADA" || v.fulfillmentStatus === "ENTREGUE";
  const aguardando = v.serviceStatus === "AGUARDANDO_PAGAMENTO" || v.serviceStatus === "AGUARDANDO_AUTORIZACAO" || v.serviceStatus === "RASCUNHO";

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-gray-500">Encomenda nº {v.number}{v.historical ? " · importada" : ""}</p>
            <h2 className="text-xl font-semibold">{v.customerName ?? "Cliente sem nome"}</h2>
          </div>
          {onFechar && <Btn variante="fantasma" onClick={onFechar}>Fechar</Btn>}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Selo tom={tomAt}>{rotAt}</Selo>
          <Selo tom={tomPg}>{rotPg}</Selo>
          {v.serviceStatus === "CONFIRMADA" && <Selo tom="cinza">{ROTULO_PRODUCAO[v.productionStatus]}</Selo>}
          {v.serviceStatus === "CONFIRMADA" && <Selo tom={finalizada ? "verde" : "cinza"}>{ROTULO_FINAL[v.fulfillmentStatus]}</Selo>}
        </div>
      </div>

      {msg && <Alerta tipo={msg.startsWith("✓") ? "ok" : "erro"}>{msg}</Alerta>}

      {!cancelada && !finalizada && !v.historical && v.serviceStatus !== "RASCUNHO" && (
        <AvisosAtendimento d={d} novo={!!novo} onContato={(t) => acao({ acao: "contato", template: t, result: "ENVIADO", note: null }, "Registrado.")} onDesistiu={() => { setMotivoInicial("Cliente desistiu da encomenda"); setAba("cancelar"); }} />
      )}

      {/* alertas de regra: nunca altera sozinho; oferece alterar, copiar a mensagem ou pedir autorização */}
      {!cancelada && v.violacoes.map((x: any) => (
        <Alerta key={x.regra} tipo="aviso" titulo={`${ROTULO_REGRA[x.regra] ?? x.regra}: precisa de atenção`}
          acoes={<>
            {["DOMINGO", "HORARIO", "DATA_BLOQUEADA", "ANTECEDENCIA"].includes(x.regra) && <Btn onClick={() => setAba("editar")}>{x.regra === "HORARIO" ? "Alterar horário" : "Alterar data"}</Btn>}
            {["DOMINGO", "HORARIO", "DATA_BLOQUEADA", "ANTECEDENCIA"].includes(x.regra) && <BotaoCopiar rotulo="Copiar mensagem para o cliente" texto={x.regra === "DOMINGO" ? "Olá! Infelizmente não realizamos encomendas aos domingos. Podemos agendar para outro dia, de segunda a sábado? 🍪" : x.regra === "HORARIO" ? `Olá! As retiradas de encomendas são realizadas ${d.mensagens.modelos.find((m: any) => m.id === "horario")?.texto?.replace(/^.*realizadas /, "").replace(/\. Qual.*$/, "") ?? "de segunda a sábado, das 12h às 19h30"}. Qual horário nesse período fica melhor para você? 🍪` : x.mensagem} />}
            <Btn onClick={() => setAba("autorizar")}>Solicitar autorização administrativa</Btn>
          </>}>
          {x.mensagem}
        </Alerta>
      ))}
      {v.faltando.length > 0 && !cancelada && <Alerta tipo="aviso" titulo="Faltam dados para confirmar">{v.faltando.join(" · ")}. <button className="font-semibold underline" onClick={() => setAba("editar")}>Preencher agora</button></Alerta>}
      {v.preReservaVencida && <Alerta tipo="aviso" titulo="Pré-reserva vencida">Passou do prazo sem entrada confirmada. Se o cliente pagar agora, confira a disponibilidade da data antes de confirmar.</Alerta>}
      {v.fin.excessoCents > 0 && <Alerta tipo="aviso" titulo="Pagamento acima do total">Foi pago {R$(v.fin.excessoCents)} a mais. Revise com a Administração (devolução só com estorno autorizado).</Alerta>}

      {/* dados */}
      <Card className="space-y-2 text-sm">
        <Linha r="WhatsApp" v={<span className="flex flex-wrap items-center gap-2">{telBonito(v.phone)}{d.mensagens.whatsapp && <a className="font-semibold text-[#651D35] underline" href={d.mensagens.whatsapp} target="_blank" rel="noreferrer">Abrir WhatsApp</a>}</span>} />
        <Linha r="Retirada" v={`${v.pickupDate ? brData(v.pickupDate) : "sem data"} às ${hora(v.pickupMin)}${v.modality === "ENTREGA" ? " (entrega autorizada)" : ""}`} />
        <Linha r="Atendente que pegou" v={v.attendantName ?? v.attendant?.nome ?? v.attendantNote ?? "—"} />
        <Linha r="Cadastrada por" v={`${v.createdBy} em ${new Date(v.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`} />
        {v.confirmedBy && <Linha r="Confirmada por" v={`${v.confirmedBy} em ${new Date(v.confirmedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`} />}
        {v.specialType && <Linha r="Tipo" v={<b>{({ PATROCINIO: "Patrocínio da dona", PARCERIA: "Parceria da loja", PAGO_DIRETO_DONA: "Pago direto à dona" } as Record<string, string>)[v.specialType] ?? v.specialType}</b>} />}
        {v.packaging && <Linha r="Embalagem" v={v.packaging} />}
        {v.keyword && <Linha r="Palavra-chave" v={<b className="tracking-wide">{v.keyword}</b>} />}
        {v.notes && <Linha r="Observações" v={v.notes} />}
        {d.pickedUpBy && <Linha r="Retirada por" v={`${d.pickedUpBy} em ${new Date(d.pickedUpAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`} />}
        {d.cancelReason && <Linha r="Motivo do cancelamento" v={d.cancelReason} />}
      </Card>

      <Card className="space-y-2">
        <p className="text-sm font-semibold">Produtos</p>
        {v.items.length === 0 && <p className="text-sm text-gray-500">Nenhum produto cadastrado.</p>}
        {v.items.map((i: any) => (
          <div key={i.id} className="flex justify-between gap-3 text-sm"><span>{i.quantity > 1 ? `${i.quantity} × ` : ""}{i.label}</span><span className="whitespace-nowrap font-medium">{R$(i.totalCents)}</span></div>
        ))}
      </Card>

      {/* financeiro */}
      <Card className="space-y-2">
        <p className="text-sm font-semibold">Financeiro</p>
        <Linha r="Valor total" v={<b>{R$(v.totalCents)}</b>} />
        {v.totalCents !== v.calculatedCents && <Linha r="Calculado pelo cardápio" v={R$(v.calculatedCents)} />}
        <Linha r={`Entrada mínima (${v.fin.entradaMinimaCents && v.totalCents ? Math.round((v.fin.entradaMinimaCents / v.totalCents) * 100) : 50}%)`} v={R$(v.fin.entradaMinimaCents)} />
        <Linha r="Recebido e confirmado" v={R$(v.fin.confirmadoCents)} />
        {v.fin.informadoNaoConfirmadoCents > 0 && <Linha r="Informado, ainda não confirmado" v={<span className="text-sky-800">{R$(v.fin.informadoNaoConfirmadoCents)}</span>} />}
        <div className={cx("rounded-lg px-3 py-2 text-center text-sm font-bold", v.fin.quitado ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900")}>
          {v.fin.quitado ? "ENCOMENDA PAGA" : `FALTA COBRAR: ${R$(v.fin.saldoCents)}`}
        </div>
        {v.fin.temComprovanteEmConferencia && <p className="text-xs text-sky-800">Há comprovante em conferência interna — não cobre o cliente de novo.</p>}
        {d.pagamentos.length > 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-xs font-semibold text-gray-600">Histórico dos pagamentos</p>
            {d.pagamentos.map((p: any) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] p-2 text-sm">
                <div>
                  <p className="font-medium">{p.isRefund ? "Estorno " : ""}{R$(p.state === "CONFIRMADO" ? p.confirmedCents ?? p.amountCents : p.amountCents)} · {p.method === "PIX" ? "Pix" : p.method === "CARTAO" ? "Cartão" : "Dinheiro"}</p>
                  <p className="text-xs text-gray-500">{ROTULO_ESTADO[p.state]} · recebido por {p.recebidoPor}{p.confirmadoPor ? ` · confirmado por ${p.confirmadoPor}` : ""}{p.scheduled ? " · AGENDADO" : ""}</p>
                  {p.attachmentId && <a className="text-xs font-semibold text-[#651D35] underline" href={`/api/encomendas/arquivos/${p.attachmentId}`} target="_blank" rel="noreferrer">Ver comprovante original</a>}
                </div>
                {!p.isRefund && <ConferirPagamento p={p} nivel={nivel} onFeito={aposAcao} />}
                {nivel === "ADMIN" && p.state === "CONFIRMADO" && !p.isRefund && <Btn variante="perigo" onClick={() => setAba("estorno")}>Estornar…</Btn>}
              </div>
            ))}
          </div>
        )}
        {!cancelada && !finalizada && <Btn onClick={() => setAba(aba === "pagar" ? "" : "pagar")}>Registrar pagamento</Btn>}
      </Card>

      {aba === "pagar" && <PagarForm onSalvar={(m, c, n) => acao({ acao: "pagamento", method: m, amountCents: c, note: n }, "Pagamento registrado.")} onCancelar={() => setAba("")} />}
      {aba === "estorno" && <EstornoForm orderId={v.id} pagamentos={d.pagamentos.filter((p: any) => p.state === "CONFIRMADO" && !p.isRefund)} onFeito={aposAcao} onCancelar={() => setAba("")} />}

      {/* ações */}
      {!cancelada && (
        <Card className="space-y-3">
          <p className="text-sm font-semibold">Ações</p>
          <div className="flex flex-wrap gap-2">
            {aguardando && <Btn variante="primario" onClick={() => acao({ acao: "confirmar", conferiuDisponibilidade: v.preReservaVencida ? window.confirm("A pré-reserva passou do prazo. Você conferiu que a data ainda está disponível?") : undefined }, "Encomenda confirmada.")}>Confirmar encomenda</Btn>}
            {v.serviceStatus === "CONFIRMADA" && !finalizada && v.productionStatus === "AGUARDANDO" && <Btn onClick={() => acao({ acao: "producao", status: "EM_PRODUCAO" })}>Iniciar produção</Btn>}
            {v.serviceStatus === "CONFIRMADA" && !finalizada && v.productionStatus !== "PRONTA" && <Btn onClick={() => acao({ acao: "producao", status: "PRONTA" }, "Marcada como pronta.")}>Marcar como pronta</Btn>}
            {v.serviceStatus === "CONFIRMADA" && !finalizada && v.productionStatus === "PRONTA" && <Btn variante="primario" onClick={() => setAba("retirada")}>Registrar retirada</Btn>}
            {d.especial && v.serviceStatus !== "RASCUNHO" && !finalizada && !(v.serviceStatus === "CONFIRMADA" && v.productionStatus === "PRONTA") && <Btn variante="primario" onClick={() => setAba("retirada")}>Dar baixa (entregue)</Btn>}
            {!finalizada && <Btn onClick={() => setAba(aba === "editar" ? "" : "editar")}>Editar / remarcar</Btn>}
            <Btn onClick={() => setAba("autorizar")}>Pedir autorização</Btn>
            {!finalizada && <Btn variante="perigo" onClick={() => setAba("cancelar")}>Cancelar encomenda</Btn>}
          </div>
          {aguardando && !v.fin.entradaOk && <p className="text-xs text-gray-500">Para confirmar: entrada mínima confirmada no banco, dados completos e regras atendidas.</p>}
        </Card>
      )}

      {v.serviceStatus !== "CANCELADA" && <BlocoImpressao id={v.id} impressao={d.impressao} onFeito={aposAcao} />}

      {aba === "editar" && <EditarForm d={d} onFeito={async () => { setAba(""); await aposAcao(); }} onCancelar={() => setAba("")} />}
      {aba === "autorizar" && <AutorizarForm violacoes={v.violacoes} total={v.totalCents} onEnviar={(rule, just, valor) => acao({ acao: "autorizacao", rule, justification: just, valueCents: valor }, "Pedido de autorização enviado à Administração.")} onCancelar={() => setAba("")} />}
      {aba === "cancelar" && <MotivoForm inicial={motivoInicial} titulo="Cancelar encomenda" rotulo="Motivo do cancelamento" botao="Confirmar cancelamento" onEnviar={(m) => acao({ acao: "cancelar", motivo: m }, "Encomenda cancelada. O histórico foi mantido.")} onCancelar={() => setAba("")} />}
      {aba === "retirada" && <RetiradaForm saldo={d.especial ? 0 : v.fin.saldoCents} onEnviar={(q, k) => acao({ acao: "retirada", quemRetirou: q, palavraChave: k }, "Retirada registrada.")} onCancelar={() => setAba("")} />}

      {/* autorizações */}
      {d.autorizacoes.length > 0 && (
        <Card className="space-y-2">
          <p className="text-sm font-semibold">Autorizações</p>
          {d.autorizacoes.map((a: any) => (
            <div key={a.id} className="rounded-lg border border-[#E5E7EB] p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><b>{ROTULO_REGRA[a.rule]}</b><Selo tom={a.status === "APROVADA" ? "verde" : a.status === "REJEITADA" ? "vermelho" : "ambar"}>{a.status === "APROVADA" ? "Aprovada" : a.status === "REJEITADA" ? "Rejeitada" : "Esperando a Administração"}</Selo></div>
              <p className="text-gray-600">{a.justification}{a.valueCents != null ? ` · valor ${R$(a.valueCents)}` : ""}</p>
              <p className="text-xs text-gray-500">Pedido por {a.pedidoPor}{a.decididoPor ? ` · decidido por ${a.decididoPor}` : ""}{a.decisao ? ` — ${a.decisao}` : ""}</p>
              {a.status === "PENDENTE" && nivel === "ADMIN" && <DecidirAut id={a.id} onFeito={aposAcao} />}
            </div>
          ))}
          <p className="text-xs text-gray-500">Autorizar não equivale a confirmar o pagamento no banco.</p>
        </Card>
      )}

      {/* mensagens e cobrança */}
      {!cancelada && <Mensagens d={d} onContato={(t, r, n) => acao({ acao: "contato", template: t, result: r, note: n }, "Contato registrado.")} />}
      {v.serviceStatus === "CONFIRMADA" && d.mensagens.confirmacao && (
        <Card className="space-y-2">
          <p className="text-sm font-semibold">Mensagem de confirmação para o cliente</p>
          <pre className="whitespace-pre-wrap rounded-lg font-sans bg-[#F7F8FA] p-3 text-sm">{d.mensagens.confirmacao}</pre>
          <div className="flex flex-wrap gap-2"><BotaoCopiar texto={d.mensagens.confirmacao} />{v.phone && <a className="inline-flex min-h-[44px] items-center rounded-lg border border-[#E5E7EB] px-4 text-sm font-semibold" target="_blank" rel="noreferrer" href={`https://wa.me/${v.phone}?text=${encodeURIComponent(d.mensagens.confirmacao)}`}>Abrir WhatsApp</a>}</div>
        </Card>
      )}

      {d.originalForm && (
        <Card><details><summary className="cursor-pointer text-sm font-semibold">Formulário original recebido pelo WhatsApp</summary><pre className="mt-2 whitespace-pre-wrap rounded-lg font-sans bg-[#F7F8FA] p-3 text-xs">{d.originalForm}</pre></details></Card>
      )}

      <Card className="space-y-2">
        <p className="text-sm font-semibold">Histórico completo</p>
        <ol className="space-y-2">
          {d.eventos.map((e: any) => (
            <li key={e.id} className="border-l-2 border-[#E5E7EB] pl-3 text-sm">
              <p className="font-medium">{ROTULO_EVENTO[e.action] ?? e.action}</p>
              <p className="text-xs text-gray-500">{e.por} · {new Date(e.em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
              {e.nota && <p className="text-xs text-gray-700">“{e.nota}”</p>}
              {(e.action === "ALTERADA" || e.action === "REMARCADA") && e.antes && e.depois && <Diferencas antes={e.antes} depois={e.depois} />}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}

function Linha({ r, v }: { r: string; v: React.ReactNode }) {
  return <div className="flex justify-between gap-4"><span className="text-gray-500">{r}</span><span className="text-right">{v}</span></div>;
}

const NOME_CAMPO: Record<string, string> = { cliente: "Cliente", telefone: "Telefone", data: "Data", hora: "Horário (min.)", obs: "Observações", modalidade: "Modalidade", atendente: "Atendente", total: "Total (centavos)", itens: "Produtos" };
function Diferencas({ antes, depois }: { antes: any; depois: any }) {
  const mudou = Object.keys(NOME_CAMPO).filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(depois[k]));
  if (mudou.length === 0) return null;
  return <ul className="mt-1 space-y-0.5 text-xs text-gray-600">{mudou.map((k) => <li key={k}><b>{NOME_CAMPO[k]}:</b> {String(Array.isArray(antes[k]) ? antes[k].join("; ") : antes[k] ?? "—")} → {String(Array.isArray(depois[k]) ? depois[k].join("; ") : depois[k] ?? "—")}</li>)}</ul>;
}

function PagarForm({ onSalvar, onCancelar }: { onSalvar: (m: "PIX" | "CARTAO" | "DINHEIRO", c: number, n: string | null) => Promise<boolean>; onCancelar: () => void }) {
  const [m, setM] = useState<"PIX" | "CARTAO" | "DINHEIRO">("PIX");
  const [v, setV] = useState("");
  const [n, setN] = useState("");
  const cents = Math.round(Number(v.replace(/\./g, "").replace(",", ".")) * 100);
  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold">Registrar pagamento</p>
      <p className="text-xs text-gray-500">Para Pix com comprovante, use “Recebi um comprovante” (guarda o original e lê os dados). Aqui é para dinheiro, cartão ou Pix sem imagem. Dinheiro entra como recebido na hora; Pix e cartão ficam aguardando a conferência no banco.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo rotulo="Forma de pagamento"><select className={inputCls} value={m} onChange={(e) => setM(e.target.value as any)}><option value="PIX">Pix</option><option value="CARTAO">Cartão</option><option value="DINHEIRO">Dinheiro</option></select></Campo>
        <Campo rotulo="Valor (R$)"><input className={inputCls} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="130,00" /></Campo>
      </div>
      <Campo rotulo="Observação (opcional)"><input className={inputCls} value={n} onChange={(e) => setN(e.target.value)} /></Campo>
      <div className="flex gap-2"><Btn variante="primario" disabled={!(cents > 0)} onClick={() => onSalvar(m, cents, n || null)}>Salvar pagamento</Btn><Btn onClick={onCancelar}>Cancelar</Btn></div>
    </Card>
  );
}

function EstornoForm({ orderId, pagamentos, onFeito, onCancelar }: { orderId: string; pagamentos: any[]; onFeito: () => void; onCancelar: () => void }) {
  const [pid, setPid] = useState(pagamentos[0]?.id ?? "");
  const [v, setV] = useState("");
  const [mot, setMot] = useState("");
  const [arq, setArq] = useState<File | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function enviar() {
    if (!arq || ocupado) return;
    setOcupado(true); setErro(null);
    const f = new FormData(); f.append("file", arq);
    const up = await chamar("/api/encomendas/arquivos", { method: "POST", body: f });
    if (!up.ok) { setOcupado(false); return setErro(up.erro); }
    const r = await postar(`/api/encomendas/${orderId}/acao`, { acao: "estorno", paymentId: pid, amountCents: Math.round(Number(v.replace(/\./g, "").replace(",", ".")) * 100), motivo: mot, attachmentId: up.dados.id });
    setOcupado(false);
    if (!r.ok) return setErro(r.erro);
    onFeito(); onCancelar();
  }
  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold">Estorno (só a Administração, com comprovante da devolução)</p>
      <Campo rotulo="Pagamento a estornar"><select className={inputCls} value={pid} onChange={(e) => setPid(e.target.value)}>{pagamentos.map((p) => <option key={p.id} value={p.id}>{R$(p.confirmedCents ?? p.amountCents)} — {new Date(p.em).toLocaleDateString("pt-BR")}</option>)}</select></Campo>
      <Campo rotulo="Valor devolvido (R$)"><input className={inputCls} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /></Campo>
      <Campo rotulo="Motivo"><input className={inputCls} value={mot} onChange={(e) => setMot(e.target.value)} /></Campo>
      <Campo rotulo="Comprovante da devolução (foto, print ou PDF)"><input type="file" accept="image/*,application/pdf" onChange={(e) => setArq(e.target.files?.[0] ?? null)} /></Campo>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      <div className="flex gap-2"><Btn variante="perigo" disabled={ocupado || !arq || !pid} onClick={enviar}>Registrar estorno</Btn><Btn onClick={onCancelar}>Cancelar</Btn></div>
    </Card>
  );
}

function MotivoForm({ titulo, rotulo, botao, onEnviar, onCancelar, inicial = "" }: { titulo: string; rotulo: string; botao: string; onEnviar: (m: string) => Promise<boolean>; onCancelar: () => void; inicial?: string }) {
  const [m, setM] = useState(inicial);
  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold">{titulo}</p>
      <Campo rotulo={rotulo}><input className={inputCls} value={m} onChange={(e) => setM(e.target.value)} /></Campo>
      <div className="flex gap-2"><Btn variante="perigo" disabled={m.trim().length < 3} onClick={() => onEnviar(m)}>{botao}</Btn><Btn onClick={onCancelar}>Voltar</Btn></div>
    </Card>
  );
}

function RetiradaForm({ saldo, onEnviar, onCancelar }: { saldo: number; onEnviar: (q: string, k: string | null) => Promise<boolean>; onCancelar: () => void }) {
  const [q, setQ] = useState("");
  const [k, setK] = useState("");
  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold">Registrar retirada</p>
      {saldo > 0 && <Alerta tipo="aviso">Há saldo a receber de {R$(saldo)}. Registre o pagamento antes (ou peça autorização para entregar com saldo).</Alerta>}
      <Campo rotulo="Quem retirou (nome)"><input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} /></Campo>
      <Campo rotulo="Palavra-chave informada pelo cliente"><input className={inputCls} value={k} onChange={(e) => setK(e.target.value)} placeholder="Ex.: CARAMELO DOURADO" autoCapitalize="characters" /></Campo>
      <div className="flex gap-2"><Btn variante="primario" disabled={q.trim().length < 2} onClick={() => onEnviar(q, k || null)}>Confirmar entrega ao cliente</Btn><Btn onClick={onCancelar}>Voltar</Btn></div>
    </Card>
  );
}

function AutorizarForm({ violacoes, total, onEnviar, onCancelar }: { violacoes: any[]; total: number; onEnviar: (r: string, j: string, v: number | null) => Promise<boolean>; onCancelar: () => void }) {
  const regras = [...new Set([...violacoes.map((x) => x.regra), "SALDO_RETIRADA", "OUTRA"])];
  const [rule, setRule] = useState(regras[0]);
  const [j, setJ] = useState("");
  const [v, setV] = useState("");
  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold">Solicitar autorização à Administração</p>
      <p className="text-xs text-gray-500">A autorização vale só para esta encomenda e fica registrada com o motivo.</p>
      <Campo rotulo="O que precisa de autorização"><select className={inputCls} value={rule} onChange={(e) => setRule(e.target.value)}>{regras.map((r) => <option key={r} value={r}>{ROTULO_REGRA[r] ?? r}</option>)}</select></Campo>
      {rule === "PRECO" && <Campo rotulo="Valor total proposto (R$)" dica={`O cardápio calcula ${R$(total)}.`}><input className={inputCls} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /></Campo>}
      <Campo rotulo="Justificativa"><textarea className={inputCls} rows={3} value={j} onChange={(e) => setJ(e.target.value)} /></Campo>
      <div className="flex gap-2"><Btn variante="primario" disabled={j.trim().length < 5} onClick={() => onEnviar(rule, j, rule === "PRECO" && v ? Math.round(Number(v.replace(/\./g, "").replace(",", ".")) * 100) : null)}>Enviar pedido</Btn><Btn onClick={onCancelar}>Voltar</Btn></div>
    </Card>
  );
}

/** O que o atendente ainda precisa fazer com esta encomenda: avisar o cliente, avisar a produção e cobrar a entrada. */
function AvisosAtendimento({ d, novo, onContato, onDesistiu }: { d: Detalhe; novo: boolean; onContato: (t: string) => Promise<boolean>; onDesistiu: () => void }) {
  const v = d.view;
  const contatos: { template: string; em: string }[] = d.contatos;
  const ultimo = (t: string) => contatos.filter((c) => c.template === t).reduce((m, c) => Math.max(m, new Date(c.em).getTime()), 0);
  const ajuste = d.horarioAjustado ? new Date(d.horarioAjustado.em).getTime() : 0;
  const registroFeito = ultimo("registro") > 0 && ultimo("registro") >= ajuste;
  const producaoFeita = ultimo("producao") > 0;
  const naoPagou = !v.fin.entradaOk && !v.fin.temComprovanteEmConferencia;
  const cobrancaFeita = ultimo("entrada") > 0;
  const texto = (id: string): string => d.mensagens.modelos.find((m: any) => m.id === id)?.texto ?? "";
  const zap = (t: string) => (v.phone ? `https://wa.me/${v.phone}?text=${encodeURIComponent(t)}` : null);
  const tudoFeito = registroFeito && producaoFeita && !naoPagou;
  if (tudoFeito && !novo) return null;

  const Item = ({ ok, titulo, ajuda, modelo, template, extra, cliente = true }: { ok: boolean; titulo: string; ajuda?: string; modelo: string; template: string; extra?: React.ReactNode; cliente?: boolean }) => (
    <div className={cx("space-y-2 rounded-lg border p-3", ok ? "border-emerald-200 bg-emerald-50/50" : "border-amber-300 bg-amber-50/60")}>
      <p className="text-sm font-semibold">{ok ? "✓" : "●"} {titulo}{ok ? " — feito" : ""}</p>
      {!ok && (
        <>
          {ajuda && <p className="text-xs text-gray-600">{ajuda}</p>}
          <pre className="whitespace-pre-wrap rounded-lg bg-white p-3 font-sans text-sm">{texto(modelo)}</pre>
          <div className="flex flex-wrap gap-2">
            <BotaoCopiar texto={texto(modelo)} />
            {cliente && zap(texto(modelo)) && <a className="inline-flex min-h-[44px] items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-sm font-semibold" target="_blank" rel="noreferrer" href={zap(texto(modelo))!}>Abrir WhatsApp</a>}
            <Btn variante="primario" onClick={() => onContato(template)}>{cliente ? "Já enviei ao cliente" : "Produção avisada"}</Btn>
            {extra}
          </div>
        </>
      )}
    </div>
  );

  return (
    <Card className="space-y-3 border-[#651D35]/30">
      {novo && <Alerta tipo="ok" titulo={`Encomenda nº ${v.number} registrada`}>Ela já está no calendário{naoPagou ? ", aguardando o pagamento" : ""}. Agora faça os avisos abaixo para nada ficar esquecido.</Alerta>}
      <p className="text-sm font-semibold">Avisos do atendimento</p>
      {d.horarioAjustado && !registroFeito && <Alerta tipo="aviso" titulo={`Horário ajustado para ${hora(d.horarioAjustado.para)}`}>O cliente pediu {d.horarioAjustado.de != null ? hora(d.horarioAjustado.de) : "um horário fora da janela"}, mas as retiradas são só dentro do horário de funcionamento. <b>Avise o cliente</b> — a mensagem de registro abaixo já traz esse aviso.</Alerta>}
      <Item ok={registroFeito} titulo="Avisar o cliente do registro (com as pendências)" modelo="registro" template="registro" ajuda={naoPagou ? "Essa mensagem já cobra a entrada de 50% (ou o valor total, como o cliente preferir)." : undefined} />
      <Item ok={producaoFeita} titulo="Avisar a produção" cliente={false} modelo="producao" template="producao" ajuda="Envie no grupo da produção. Só marque depois de avisar." />
      {naoPagou && (
        <Item ok={false} titulo="Cobrar o cliente: ainda não pagou" modelo="entrada" template="entrada" ajuda={cobrancaFeita ? "A cobrança já foi enviada antes. Envie de novo se o cliente ainda não pagou; se não quiser mais, marque a desistência." : "Cobre pelo menos a entrada de 50%; o cliente pode pagar o valor total se preferir."} extra={<Btn variante="perigo" onClick={onDesistiu}>Cliente desistiu</Btn>} />
      )}
    </Card>
  );
}

function DecidirAut({ id, onFeito }: { id: string; onFeito: () => void }) {
  const [nota, setNota] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  async function dec(aprovar: boolean) {
    const r = await postar("/api/encomendas/autorizacoes", { id, aprovar, nota: nota || null });
    if (!r.ok) return setErro(r.erro);
    onFeito();
  }
  return (
    <div className="mt-2 space-y-2">
      <input className={inputCls} placeholder="Observação (obrigatória para não autorizar)" value={nota} onChange={(e) => setNota(e.target.value)} />
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      <div className="flex gap-2"><Btn variante="primario" onClick={() => dec(true)}>Autorizar</Btn><Btn variante="perigo" onClick={() => dec(false)}>Não autorizar</Btn></div>
    </div>
  );
}

function Mensagens({ d, onContato }: { d: Detalhe; onContato: (t: string, r: string, n: string | null) => Promise<boolean> }) {
  const modelos: { id: string; titulo: string; texto: string }[] = d.mensagens.modelos;
  const [sel, setSel] = useState(d.view.fin.entradaOk ? "saldo" : d.view.fin.temComprovanteEmConferencia ? "comprovante" : "entrada");
  const [res, setRes] = useState("ENVIADO");
  const [nota, setNota] = useState("");
  const m = modelos.find((x) => x.id === sel) ?? modelos[0];
  const emConferencia = d.view.fin.temComprovanteEmConferencia;
  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold">Mensagens e cobrança</p>
      {emConferencia && <Alerta tipo="info">Já existe comprovante em conferência interna. Não cobre o cliente novamente.</Alerta>}
      <select className={inputCls} value={sel} onChange={(e) => setSel(e.target.value)}>{modelos.map((x) => <option key={x.id} value={x.id}>{x.titulo}</option>)}</select>
      <pre className="whitespace-pre-wrap rounded-lg font-sans bg-[#F7F8FA] p-3 text-sm">{m.texto}</pre>
      <div className="flex flex-wrap gap-2">
        <BotaoCopiar texto={m.texto} />
        {d.view.phone && <a className="inline-flex min-h-[44px] items-center rounded-lg border border-[#E5E7EB] px-4 text-sm font-semibold" target="_blank" rel="noreferrer" href={`https://wa.me/${d.view.phone}?text=${encodeURIComponent(m.texto)}`}>Abrir WhatsApp</a>}
      </div>
      <div className="rounded-lg border border-[#E5E7EB] p-3">
        <p className="text-xs font-semibold text-gray-600">Registrar o contato de verdade (copiar ou abrir o WhatsApp não conta como enviado)</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <select className={inputCls} value={res} onChange={(e) => setRes(e.target.value)}><option value="ENVIADO">Mensagem enviada</option><option value="RESPONDEU">Cliente respondeu</option><option value="PROMETEU_PAGAR">Cliente prometeu pagar</option><option value="SEM_RESPOSTA">Sem resposta</option></select>
          <input className={inputCls} placeholder="Observação (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} />
        </div>
        <Btn className="mt-2" onClick={() => onContato(m.id, res, nota || null)}>Registrar contato</Btn>
        {d.contatos.length > 0 && <ul className="mt-2 space-y-1 text-xs text-gray-600">{d.contatos.slice(0, 5).map((c: any) => <li key={c.id}>{new Date(c.em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} — {c.por}: {c.result.toLowerCase().replace("_", " ")}{c.note ? ` (${c.note})` : ""}</li>)}</ul>}
      </div>
    </Card>
  );
}

function EditarForm({ d, onFeito, onCancelar }: { d: Detalhe; onFeito: () => void; onCancelar: () => void }) {
  const v = d.view;
  const [cat, setCat] = useState<{ catalogo: Catalogo; regras: ConfigRegras } | null>(null);
  const [nome, setNome] = useState<string>(v.customerName ?? "");
  const [tel, setTel] = useState<string>(v.phone ?? "");
  const [data, setData] = useState<string>(v.pickupDate ?? "");
  const [min, setMin] = useState<number | null>(v.pickupMin);
  const [obs, setObs] = useState<string>(v.notes ?? "");
  const [at, setAt] = useState<string>(v.attendantName ?? v.attendant?.nome ?? "");
  const [itens, setItens] = useState<EntradaItem[] | null>(null);
  const [just, setJust] = useState("");
  const [informado, setInformado] = useState<boolean>(v.informedTotalCents !== null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    chamar("/api/encomendas/catalogo").then((r) => r.ok && setCat({ catalogo: r.dados.catalogo, regras: r.dados.regras }));
  }, []);
  const orc = useOrcamento(itens ?? [], data || null, min);
  if (!cat) return <Carregando />;
  const confirmada = v.serviceStatus === "CONFIRMADA";

  async function salvar() {
    setOcupado(true); setErro(null);
    const corpo: Record<string, unknown> = { versaoEsperada: v.version, justificativa: just || null, customerName: nome, phone: tel || null, dataIso: data || null, horario: min, notes: obs, attendantName: at.trim().length >= 2 && at.trim() !== (v.attendantName ?? "") ? at.trim() : undefined };
    if (itens) corpo.itens = itens;
    if (!informado && v.informedTotalCents !== null) corpo.informedTotalCents = null;
    const r = await editar(`/api/encomendas/${v.id}`, corpo);
    setOcupado(false);
    if (!r.ok) return setErro(r.erro);
    onFeito();
  }

  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold">Editar / remarcar (o pedido continua o mesmo; o antes e o depois ficam no histórico)</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo rotulo="Nome do cliente"><input className={inputCls} value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
        <Campo rotulo="Telefone/WhatsApp"><input className={inputCls} value={tel} onChange={(e) => setTel(e.target.value)} inputMode="tel" /></Campo>
        <Campo rotulo="Data da retirada"><input className={inputCls} type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
        <Campo rotulo="Horário da retirada"><HorarioSelect regras={cat.regras} dataIso={data || null} valor={min} onChange={setMin} /></Campo>
        <Campo rotulo="Atendente que pegou a encomenda"><input className={inputCls} value={at} onChange={(e) => setAt(e.target.value)} maxLength={80} /></Campo>
        <Campo rotulo="Observações"><input className={inputCls} value={obs} onChange={(e) => setObs(e.target.value)} /></Campo>
      </div>
      {v.informedTotalCents !== null && (
        <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-[#651D35]" checked={informado} onChange={(e) => setInformado(e.target.checked)} />Manter o valor informado no formulário ({R$(v.informedTotalCents)}) — desmarque para usar o valor do cardápio ({R$(v.calculatedCents)})</label>
      )}
      {itens === null ? (
        <Btn onClick={() => setItens([])}>Alterar produtos…</Btn>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-amber-800">Monte a lista completa de produtos de novo: ela substitui a atual e o valor é recalculado com o cardápio de hoje.</p>
          <ItensEditor catalogo={cat.catalogo} itens={itens} onChange={setItens} />
          <ResumoOrcamento o={orc} />
        </div>
      )}
      <Campo rotulo={confirmada ? "Justificativa da alteração (obrigatória, encomenda já confirmada)" : "Justificativa (opcional)"}><input className={inputCls} value={just} onChange={(e) => setJust(e.target.value)} /></Campo>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      <div className="flex gap-2"><Btn variante="primario" disabled={ocupado} onClick={salvar}>Salvar alterações</Btn><Btn onClick={onCancelar}>Cancelar</Btn></div>
      <p className="text-xs text-gray-500">As regras de domingo, horário, data bloqueada e antecedência são conferidas de novo ao salvar.</p>
    </Card>
  );
}
