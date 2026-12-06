"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alerta, Btn, Campo, Card, Carregando, R$, ROTULO_REGRA, Vazio, brData, chamar, cx, inputCls, postar, editar, relogio } from "@/components/enc/ui";
import Link from "next/link";
import { ConfigImpressoraAdmin } from "@/components/enc/Impressao";
import { Importar } from "@/components/enc/Importar";

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const paraCents = (v: string) => Math.round(Number(v.replace(/\./g, "").replace(",", ".")) * 100);
const deCents = (c: number) => (c / 100).toFixed(2).replace(".", ",");
const minDe = (h: string) => { const [a, b] = h.split(":").map(Number); return a * 60 + (b || 0); };

type Adm = any;

function useAdmin() {
  const [d, setD] = useState<Adm | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const carregar = useCallback(async () => { const r = await chamar("/api/encomendas/admin"); if (!r.ok) setErro(r.erro); else { setErro(null); setD(r.dados); } }, []);
  useEffect(() => { carregar(); }, [carregar]);
  const enviar = async (corpo: Record<string, unknown>, msg = "Salvo.") => {
    setOk(null); setErro(null);
    const r = await postar("/api/encomendas/admin", corpo);
    if (!r.ok) { setErro(r.erro); return false; }
    setOk(msg); await carregar(); return true;
  };
  return { d, erro, ok, enviar };
}

function Regras({ a }: { a: ReturnType<typeof useAdmin> }) {
  const d = a.d!;
  const c = d.config;
  const [f, setF] = useState({ depositPercent: String(c.depositPercent), fruitAddonCents: deCents(c.fruitAddonCents), minLeadDays: String(c.minLeadDays), maxLeadDays: String(c.maxLeadDays), slotStepMin: String(c.slotStepMin), preBookingHours: String(c.preBookingHours) });
  const [dataNova, setDataNova] = useState("");
  const [motivo, setMotivo] = useState("");
  const horarios: Record<number, any> = Object.fromEntries(d.horarios.map((h: any) => [h.weekday, h]));
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h2 className="font-semibold">Regras gerais</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo rotulo="Entrada (%)"><input className={inputCls} inputMode="numeric" value={f.depositPercent} onChange={(e) => setF({ ...f, depositPercent: e.target.value })} /></Campo>
          <Campo rotulo="Adicional de frutas (R$)"><input className={inputCls} inputMode="decimal" value={f.fruitAddonCents} onChange={(e) => setF({ ...f, fruitAddonCents: e.target.value })} /></Campo>
          <Campo rotulo="Prazo da pré-reserva (horas)"><input className={inputCls} inputMode="numeric" value={f.preBookingHours} onChange={(e) => setF({ ...f, preBookingHours: e.target.value })} /></Campo>
          <Campo rotulo="Antecedência mínima (dias)"><input className={inputCls} inputMode="numeric" value={f.minLeadDays} onChange={(e) => setF({ ...f, minLeadDays: e.target.value })} /></Campo>
          <Campo rotulo="Antecedência máxima (dias)"><input className={inputCls} inputMode="numeric" value={f.maxLeadDays} onChange={(e) => setF({ ...f, maxLeadDays: e.target.value })} /></Campo>
          <Campo rotulo="Intervalo dos horários (min)"><input className={inputCls} inputMode="numeric" value={f.slotStepMin} onChange={(e) => setF({ ...f, slotStepMin: e.target.value })} /></Campo>
        </div>
        <Btn variante="primario" onClick={() => a.enviar({ acao: "config", depositPercent: Number(f.depositPercent), fruitAddonCents: paraCents(f.fruitAddonCents), minLeadDays: Number(f.minLeadDays), maxLeadDays: Number(f.maxLeadDays), slotStepMin: Number(f.slotStepMin), preBookingHours: Number(f.preBookingHours) })}>Salvar regras</Btn>
        <p className="text-xs text-gray-500">Vale para novas encomendas e para a conferência das existentes. Não altera o caixa do Delivery.</p>
      </Card>
      <Card className="space-y-3">
        <h2 className="font-semibold">Horários de retirada</h2>
        <p className="text-xs text-gray-500">Vale para cardápio, formulário, cadastro manual, leitura automática, calendário, remarcação e confirmação. Não interfere na abertura nem no fechamento do caixa do Delivery.</p>
        {[1, 2, 3, 4, 5, 6, 0].map((w) => <LinhaHorario key={w} w={w} h={horarios[w]} onSalvar={(x) => a.enviar({ acao: "horario", weekday: w, ...x })} />)}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-semibold">Datas bloqueadas</h2>
        <div className="flex flex-wrap items-end gap-2">
          <Campo rotulo="Data"><input type="date" className={inputCls} value={dataNova} onChange={(e) => setDataNova(e.target.value)} /></Campo>
          <Campo rotulo="Motivo"><input className={inputCls} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: feriado" /></Campo>
          <Btn variante="primario" disabled={!dataNova || motivo.trim().length < 3} onClick={async () => { if (await a.enviar({ acao: "bloquear-data", dataIso: dataNova, motivo })) { setDataNova(""); setMotivo(""); } }}>Bloquear</Btn>
        </div>
        {d.bloqueadas.length === 0 ? <p className="text-sm text-gray-500">Nenhuma data bloqueada.</p> : <ul className="space-y-1">{d.bloqueadas.map((b: any) => <li key={b.id} className="flex items-center justify-between gap-2 text-sm"><span><b>{brData(b.data)}</b> — {b.motivo}</span><Btn variante="fantasma" onClick={() => a.enviar({ acao: "desbloquear-data", id: b.id }, "Data liberada.")}>Liberar</Btn></li>)}</ul>}
      </Card>
    </div>
  );
}

function LinhaHorario({ w, h, onSalvar }: { w: number; h?: { enabled: boolean; openMin: number; closeMin: number }; onSalvar: (x: { enabled: boolean; openMin: number; closeMin: number }) => void }) {
  const [on, setOn] = useState(h?.enabled ?? false);
  const [ini, setIni] = useState(relogio(h?.openMin ?? 720));
  const [fim, setFim] = useState(relogio(h?.closeMin ?? 1170));
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex min-h-[44px] w-40 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />{DIAS[w]}</label>
      <input type="time" className={cx(inputCls, "max-w-[8rem]")} value={ini} disabled={!on} onChange={(e) => setIni(e.target.value)} aria-label={`${DIAS[w]} início`} />
      <span className="text-sm text-gray-500">às</span>
      <input type="time" className={cx(inputCls, "max-w-[8rem]")} value={fim} disabled={!on} onChange={(e) => setFim(e.target.value)} aria-label={`${DIAS[w]} fim`} />
      <Btn onClick={() => onSalvar({ enabled: on, openMin: minDe(ini), closeMin: minDe(fim) })}>Salvar</Btn>
      {!on && <span className="text-xs text-gray-500">Sem retirada neste dia</span>}
    </div>
  );
}

function CardapioAdmin({ a }: { a: ReturnType<typeof useAdmin> }) {
  const d = a.d!;
  const massas = d.componentes.filter((c: any) => c.role === "MASSA");
  const recheios = d.componentes.filter((c: any) => c.role === "RECHEIO");
  return (
    <div className="space-y-4">
      <Alerta tipo="aviso" titulo="Confira a classificação">Se uma massa ou recheio está como “Tradicional” ou “Especial” de forma errada, corrija abaixo: o preço do cookão segue a categoria mais cara entre massa e recheio.</Alerta>
      <Card className="space-y-2">
        <h2 className="font-semibold">Preços do cookão</h2>
        {d.precos.map((p: any) => <PrecoLinha key={p.id} p={p} onSalvar={(priceCents, active) => a.enviar({ acao: "preco-cookao", id: p.id, priceCents, active })} />)}
      </Card>
      <Card className="space-y-2">
        <h2 className="font-semibold">Massas e recheios</h2>
        {[...massas, ...recheios].map((c: any) => <ComponenteLinha key={c.id} c={c} onSalvar={(x) => a.enviar({ acao: "componente-salvar", id: c.id, role: c.role, ...x })} />)}
        <NovoComponente onCriar={(x) => a.enviar({ acao: "componente-salvar", ...x }, "Item adicionado.")} />
      </Card>
      {d.produtos.filter((p: any) => p.unitFlavors?.length || p.kind !== "COOKAO").map((p: any) => (
        <Card key={p.id} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{p.name}</h2><label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" checked={p.active} onChange={(e) => a.enviar({ acao: "produto-ativo", id: p.id, active: e.target.checked })} /> Ativo no cardápio</label></div>
          <Minimos p={p} onSalvar={(minUnits, minPerFlavor) => a.enviar({ acao: "produto-minimos", id: p.id, minUnits, minPerFlavor })} />
          {p.unitFlavors.map((s: any) => <SaborLinha key={s.id} s={s} onSalvar={(x) => a.enviar({ acao: "sabor-salvar", id: s.id, productId: p.id, ...x })} />)}
          <NovoSabor onCriar={(x) => a.enviar({ acao: "sabor-salvar", productId: p.id, ...x }, "Sabor adicionado.")} />
        </Card>
      ))}
      <Card className="space-y-1"><h2 className="font-semibold">Combinações oficiais do cookão</h2><ul className="text-sm text-gray-700">{d.combos.map((c: any) => <li key={c.id} className={c.active ? "" : "text-gray-400 line-through"}>{c.name}</li>)}</ul></Card>
    </div>
  );
}

const PrecoLinha = ({ p, onSalvar }: { p: any; onSalvar: (c: number, a: boolean) => void }) => {
  const [v, setV] = useState(deCents(p.priceCents)); const [ativo, setAtivo] = useState(p.active);
  return <div className="flex flex-wrap items-center gap-2"><span className="w-44 text-sm">{p.category === "TRADICIONAL" ? "Tradicional" : "Especial"} · {p.sizeCm} cm</span><input className={cx(inputCls, "max-w-[8rem]")} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} aria-label="Preço" /><label className="flex min-h-[44px] items-center gap-1 text-sm"><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />Ativo</label><Btn onClick={() => onSalvar(paraCents(v), ativo)}>Salvar</Btn></div>;
};
const ComponenteLinha = ({ c, onSalvar }: { c: any; onSalvar: (x: { name: string; category: string; active: boolean }) => void }) => {
  const [n, setN] = useState(c.name); const [cat, setCat] = useState(c.category); const [ativo, setAtivo] = useState(c.active);
  return <div className="flex flex-wrap items-center gap-2"><span className="w-16 text-xs text-gray-500">{c.role === "MASSA" ? "Massa" : "Recheio"}</span><input className={cx(inputCls, "max-w-[14rem]")} value={n} onChange={(e) => setN(e.target.value)} aria-label="Nome" /><select className={cx(inputCls, "max-w-[10rem]")} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria"><option value="TRADICIONAL">Tradicional</option><option value="ESPECIAL">Especial</option></select><label className="flex min-h-[44px] items-center gap-1 text-sm"><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />Ativo</label><Btn onClick={() => onSalvar({ name: n, category: cat, active: ativo })}>Salvar</Btn></div>;
};
function NovoComponente({ onCriar }: { onCriar: (x: any) => Promise<boolean> }) {
  const [n, setN] = useState(""); const [role, setRole] = useState("MASSA"); const [cat, setCat] = useState("TRADICIONAL");
  return <div className="flex flex-wrap items-center gap-2 border-t border-[#E5E7EB] pt-3"><select className={cx(inputCls, "max-w-[8rem]")} value={role} onChange={(e) => setRole(e.target.value)}><option value="MASSA">Massa</option><option value="RECHEIO">Recheio</option></select><input className={cx(inputCls, "max-w-[14rem]")} placeholder="Novo nome" value={n} onChange={(e) => setN(e.target.value)} /><select className={cx(inputCls, "max-w-[10rem]")} value={cat} onChange={(e) => setCat(e.target.value)}><option value="TRADICIONAL">Tradicional</option><option value="ESPECIAL">Especial</option></select><Btn variante="primario" disabled={n.trim().length < 2} onClick={async () => { if (await onCriar({ role, name: n, category: cat, active: true })) setN(""); }}>Adicionar</Btn></div>;
}
const SaborLinha = ({ s, onSalvar }: { s: any; onSalvar: (x: { name: string; unitPriceCents: number; active: boolean }) => void }) => {
  const [n, setN] = useState(s.name); const [v, setV] = useState(deCents(s.unitPriceCents)); const [ativo, setAtivo] = useState(s.active);
  return <div className="flex flex-wrap items-center gap-2"><input className={cx(inputCls, "max-w-[14rem]")} value={n} onChange={(e) => setN(e.target.value)} aria-label="Sabor" /><input className={cx(inputCls, "max-w-[7rem]")} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} aria-label="Preço por unidade" /><label className="flex min-h-[44px] items-center gap-1 text-sm"><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />Ativo</label><Btn onClick={() => onSalvar({ name: n, unitPriceCents: paraCents(v), active: ativo })}>Salvar</Btn></div>;
};
function NovoSabor({ onCriar }: { onCriar: (x: any) => Promise<boolean> }) {
  const [n, setN] = useState(""); const [v, setV] = useState("");
  return <div className="flex flex-wrap items-center gap-2 border-t border-[#E5E7EB] pt-3"><input className={cx(inputCls, "max-w-[14rem]")} placeholder="Novo sabor" value={n} onChange={(e) => setN(e.target.value)} /><input className={cx(inputCls, "max-w-[7rem]")} inputMode="decimal" placeholder="Preço" value={v} onChange={(e) => setV(e.target.value)} /><Btn variante="primario" disabled={n.trim().length < 2 || !v} onClick={async () => { if (await onCriar({ name: n, unitPriceCents: paraCents(v), active: true })) { setN(""); setV(""); } }}>Adicionar</Btn></div>;
}
const Minimos = ({ p, onSalvar }: { p: any; onSalvar: (a: number, b: number) => void }) => {
  const [a, setA] = useState(String(p.minUnits)); const [b, setB] = useState(String(p.minPerFlavor));
  return <div className="flex flex-wrap items-end gap-2"><Campo rotulo="Mínimo no total"><input className={cx(inputCls, "max-w-[7rem]")} inputMode="numeric" value={a} onChange={(e) => setA(e.target.value)} /></Campo><Campo rotulo="Mínimo por sabor"><input className={cx(inputCls, "max-w-[7rem]")} inputMode="numeric" value={b} onChange={(e) => setB(e.target.value)} /></Campo><Btn onClick={() => onSalvar(Number(a), Number(b))}>Salvar mínimos</Btn></div>;
};

function Autorizacoes() {
  const [itens, setItens] = useState<any[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [nota, setNota] = useState<Record<string, string>>({});
  const carregar = useCallback(async () => { const r = await chamar("/api/encomendas/autorizacoes"); if (!r.ok) setErro(r.erro); else setItens(r.dados.itens); }, []);
  useEffect(() => { carregar(); }, [carregar]);
  async function decidir(id: string, aprovar: boolean) {
    const r = await postar("/api/encomendas/autorizacoes", { id, aprovar, nota: nota[id] || null });
    if (!r.ok) setErro(r.erro); else { setErro(null); carregar(); }
  }
  if (!itens) return erro ? <Alerta tipo="erro">{erro}</Alerta> : <Carregando />;
  if (itens.length === 0) return <Vazio titulo="Nenhuma autorização esperando">Quando um funcionário pedir uma exceção, ela aparece aqui.</Vazio>;
  return (
    <div className="space-y-3">
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {itens.map((a) => (
        <Card key={a.id} className="space-y-2">
          <p className="font-semibold">{ROTULO_REGRA[a.rule] ?? a.rule} — <Link className="text-[#651D35] underline" href={`/encomendas/${a.order.id}`}>nº {a.order.number}</Link> {a.order.customerName} · {brData(a.order.pickupDate)} · {R$(a.order.totalCents)}</p>
          <p className="text-sm text-gray-700">“{a.justification}” — pedido por {a.pedidoPor}{a.valueCents !== null ? ` · valor pedido ${R$(a.valueCents)}` : ""}</p>
          <input className={inputCls} placeholder="Observação da decisão (opcional)" value={nota[a.id] ?? ""} onChange={(e) => setNota({ ...nota, [a.id]: e.target.value })} />
          <div className="flex gap-2"><Btn variante="primario" onClick={() => decidir(a.id, true)}>Aprovar</Btn><Btn variante="perigo" onClick={() => decidir(a.id, false)}>Negar</Btn></div>
          <p className="text-xs text-gray-500">Aprovar libera só esta exceção, nesta encomenda. Não confirma pagamento.</p>
        </Card>
      ))}
    </div>
  );
}

function NovoLogin({ onCriado }: { onCriado: () => void }) {
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [nivel, setNivel] = useState("RESPONSAVEL");
  const [dona, setDona] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function criar() {
    setOcupado(true); setErro(null); setOk(null);
    const r = await postar("/api/encomendas/acessos", { usuario, senha, nivel, especial: dona });
    setOcupado(false);
    if (!r.ok) return setErro(r.erro);
    setOk(`Login “${usuario.trim()}” criado. No primeiro acesso a pessoa é obrigada a trocar a senha.`);
    setUsuario(""); setSenha(""); onCriado();
  }
  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold">Criar login novo</p>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {ok && <Alerta tipo="ok">{ok}</Alerta>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Campo rotulo="Usuário"><input className={inputCls} value={usuario} onChange={(e) => setUsuario(e.target.value)} autoCapitalize="none" autoComplete="off" /></Campo>
        <Campo rotulo="Senha temporária"><input className={inputCls} value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="off" /></Campo>
        <Campo rotulo="Acesso"><select className={inputCls} value={nivel} onChange={(e) => setNivel(e.target.value)}><option value="OPERACIONAL">Operacional</option><option value="RESPONSAVEL">Responsável</option></select></Campo>
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" className="h-5 w-5 accent-[#651D35]" checked={dona} onChange={(e) => setDona(e.target.checked)} />É a dona: registra patrocínio, parceria e item personalizado, em qualquer data</label>
      <Btn variante="primario" disabled={ocupado || usuario.trim().length < 3 || senha.length < 6} onClick={criar}>{ocupado ? "Criando…" : "Criar login"}</Btn>
    </Card>
  );
}

function Acessos() {
  const [itens, setItens] = useState<any[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(async () => { const r = await chamar("/api/encomendas/acessos"); if (!r.ok) setErro(r.erro); else setItens(r.dados.itens); }, []);
  useEffect(() => { carregar(); }, [carregar]);
  async function mudar(userId: string, nivel: string, especial?: boolean) {
    const r = await editar("/api/encomendas/acessos", { userId, ...(especial === undefined ? { nivel: nivel || null } : { especial }) });
    if (!r.ok) setErro(r.erro); else { setErro(null); carregar(); }
  }
  if (!itens) return erro ? <Alerta tipo="erro">{erro}</Alerta> : <Carregando />;
  return (
    <div className="space-y-3">
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      <Alerta tipo="info">“Operacional” cadastra encomendas e recebe comprovantes. “Responsável” também confere o crédito no banco. O Estoque continua separado e não aparece aqui.</Alerta>
      <NovoLogin onCriado={carregar} />
      {itens.map((u) => (
        <Card key={u.id} className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="font-semibold">{u.nome}</p><p className="text-xs text-gray-500">usuário {u.usuario}</p></div>
          <select className={cx(inputCls, "max-w-[14rem]")} value={u.ordersAccess ?? ""} onChange={(e) => mudar(u.id, e.target.value)} aria-label={`Acesso de ${u.nome}`}><option value="">Sem acesso</option><option value="OPERACIONAL">Operacional</option><option value="RESPONSAVEL">Responsável</option></select>
          {u.ordersAccess && <label className="flex w-full items-center gap-2 text-xs text-gray-700"><input type="checkbox" className="h-5 w-5 accent-[#651D35]" checked={!!u.especial} onChange={(e) => mudar(u.id, "", e.target.checked)} />Dona: registra patrocínio, parceria e item personalizado, em qualquer data</label>}
        </Card>
      ))}
    </div>
  );
}

function Destinatarios() {
  const [itens, setItens] = useState<{ id: string; name: string; phone: string; active: boolean }[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [nome, setNome] = useState("");
  const [fone, setFone] = useState("");
  const carregar = useCallback(async () => { const r = await chamar("/api/encomendas/destinatarios"); if (!r.ok) setErro(r.erro); else setItens(r.dados.itens); }, []);
  useEffect(() => { carregar(); }, [carregar]);
  async function salvar(corpo: Record<string, unknown>) {
    const r = await postar("/api/encomendas/destinatarios", corpo);
    if (!r.ok) { setErro(r.erro); return false; }
    setErro(null); setItens(r.dados.itens); return true;
  }
  if (!itens) return erro ? <Alerta tipo="erro">{erro}</Alerta> : <Carregando />;
  return (
    <div className="space-y-3">
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      <Alerta tipo="info" titulo="Lista das encomendas do dia seguinte">Quando o atendente abre o caixa do Delivery, a agenda do próximo dia de retirada é fechada e ele envia a lista (clientes, itens e quanto falta cobrar) por WhatsApp para as pessoas abaixo.</Alerta>
      {itens.map((d) => (
        <Card key={d.id} className="flex flex-wrap items-center justify-between gap-2">
          <div><p className={cx("font-semibold", !d.active && "text-gray-400 line-through")}>{d.name}</p><p className="text-xs text-gray-500">{d.phone.length === 11 ? `(${d.phone.slice(0, 2)}) ${d.phone.slice(2, 7)}-${d.phone.slice(7)}` : d.phone}</p></div>
          <Btn onClick={() => salvar({ id: d.id, nome: d.name, telefone: d.phone, ativo: !d.active })}>{d.active ? "Parar de enviar" : "Voltar a enviar"}</Btn>
        </Card>
      ))}
      {itens.length === 0 && <Vazio titulo="Ninguém cadastrado">Cadastre quem deve receber a lista.</Vazio>}
      <Card className="space-y-3">
        <p className="text-sm font-semibold">Adicionar pessoa</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo rotulo="Nome"><input className={inputCls} value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
          <Campo rotulo="WhatsApp com DDD"><input className={inputCls} value={fone} onChange={(e) => setFone(e.target.value)} inputMode="tel" placeholder="(98) 98888-7777" /></Campo>
        </div>
        <Btn variante="primario" disabled={nome.trim().length < 2 || fone.replace(/\D/g, "").length < 10} onClick={async () => { if (await salvar({ nome, telefone: fone })) { setNome(""); setFone(""); } }}>Adicionar</Btn>
      </Card>
    </div>
  );
}

export function Admin() {
  const sp = useSearchParams();
  const router = useRouter();
  const aba = sp.get("aba") ?? "autorizacoes";
  const a = useAdmin();
  const ABAS = [["autorizacoes", "Aprovações"], ["cardapio", "Cardápio e preços"], ["regras", "Regras e horários"], ["acessos", "Quem acessa"], ["lista", "Lista do dia"], ["impressora", "Impressora"], ["importar", "Importar encomendas"]] as const;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Configurações das encomendas</h1>
      <div className="flex gap-1 overflow-x-auto border-b border-[#E5E7EB]" role="tablist">
        {ABAS.map(([k, r]) => <button key={k} role="tab" aria-selected={aba === k} onClick={() => router.replace(`/encomendas/admin?aba=${k}`)} className={cx("min-h-[44px] whitespace-nowrap border-b-2 px-4 text-sm font-semibold", aba === k ? "border-[#651D35] text-[#651D35]" : "border-transparent text-gray-600")}>{r}</button>)}
      </div>
      {a.erro && <Alerta tipo="erro">{a.erro}</Alerta>}
      {a.ok && <Alerta tipo="ok">{a.ok}</Alerta>}
      {aba === "autorizacoes" && <Autorizacoes />}
      {aba === "acessos" && <Acessos />}
      {aba === "lista" && <Destinatarios />}
      {aba === "impressora" && <ConfigImpressoraAdmin />}
      {aba === "importar" && <Importar />}
      {(aba === "cardapio" || aba === "regras") && (!a.d ? <Carregando /> : aba === "cardapio" ? <CardapioAdmin a={a} /> : <Regras a={a} />)}
    </div>
  );
}
