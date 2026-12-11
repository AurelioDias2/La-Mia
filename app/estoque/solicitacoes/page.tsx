"use client";

import { useCallback, useEffect, useState } from "react";
import { api, horaBR } from "@/components/estoque/util";
import { Erro, Selo, Titulo, Vazio } from "@/components/estoque/ui";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao, pedirTexto } from "@/lib/dialogo";

type Sol = { id: string; numero: number; tipo: string; rotuloTipo: string; alvo: string | null; dados: { name?: string; phone?: string } | null; motivo: string; status: string; pedidoPor: string; criadoEm: string; resolvidoPor: string | null; resolvidoEm: string | null; resolucao: string | null; resultado: string | null };
const COR: Record<string, string> = { PENDENTE: "bg-amber-100 text-amber-800", APROVADA: "bg-green-100 text-green-800", RECUSADA: "bg-red-100 text-red-800", CANCELADA: "bg-zinc-100 text-zinc-700" };
const ROTULO: Record<string, string> = { PENDENTE: "Aguardando", APROVADA: "Aprovada", RECUSADA: "Recusada", CANCELADA: "Cancelada" };

/** Pedidos de exclusão/adição com motivo. Quem não é da Administração pede aqui; a Administração aprova (o sistema executa) ou recusa (com motivo). */
export default function Solicitacoes() {
  const { admin, gestor } = useNivel();
  const [lista, setLista] = useState<Sol[] | null>(null);
  const [status, setStatus] = useState(admin ? "PENDENTE" : "");
  const [novo, setNovo] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const carregar = useCallback(async () => { const r = await api<{ solicitacoes: Sol[] }>(`solicitacoes${status ? `?status=${status}` : ""}`); if (r.ok) setLista(r.data.solicitacoes); }, [status]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function resolver(s: Sol, aprovar: boolean, modo?: "APAGAR_TUDO" | "DESATIVAR") {
    let nota: string | null = null;
    if (!aprovar) { nota = await pedirTexto("Por que está recusando? (quem pediu vai ler)", { titulo: "Recusar pedido", botao: "Recusar", perigo: true }); if (!nota) return; }
    else if (!(await confirmarAcao(`Aprovar o pedido #${s.numero} (${s.rotuloTipo}${s.alvo ? `: ${s.alvo}` : ""})? O sistema vai executar agora.`, { botao: modo === "APAGAR_TUDO" ? "Aprovar e excluir de vez" : modo === "DESATIVAR" ? "Aprovar e só desativar" : "Aprovar e executar", perigo: modo === "APAGAR_TUDO" }))) return;
    const r = await api<{ resultado: string | null }>(`solicitacoes/${s.id}`, { corpo: { acao: "resolver", aprovar, nota, modo: modo ?? null } });
    if (!r.ok) { void avisar(r.message ?? "", "Não foi possível"); return; }
    if (aprovar && r.data.resultado) void avisar(r.data.resultado, "Feito");
    void carregar();
  }
  async function cancelar(s: Sol) {
    if (!(await confirmarAcao(`Cancelar o seu pedido #${s.numero}?`, { botao: "Cancelar pedido", perigo: true }))) return;
    const r = await api(`solicitacoes/${s.id}`, { corpo: { acao: "cancelar" } });
    if (!r.ok) void avisar(r.message ?? ""); else void carregar();
  }

  return (
    <div className="space-y-4">
      <Titulo acao={<button className="btn-primary px-4 py-2 text-sm" onClick={() => { setNovo((v) => !v); setMsg(null); }}>{novo ? "Fechar" : "+ Novo pedido"}</button>}>Solicitações</Titulo>
      <p className="text-sm text-[#71717A]">{admin ? "Pedidos da equipe para excluir ou adicionar algo. Ao aprovar, o sistema executa na hora. Nada com histórico é apagado: só desativado." : "Precisa excluir ou adicionar algo que só a Administração faz? Peça aqui, explicando o motivo. Você acompanha a resposta nesta tela e nas notificações."}</p>
      {msg && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{msg}</p>}
      {novo && <NovoPedido gestor={gestor} onEnviado={(t) => { setMsg(t); setNovo(false); void carregar(); }} />}
      <select className="field-input w-auto py-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todos</option><option value="PENDENTE">Aguardando</option><option value="APROVADA">Aprovados</option><option value="RECUSADA">Recusados</option><option value="CANCELADA">Cancelados</option></select>
      {!lista ? <p className="text-sm text-[#71717A]">Carregando…</p> : lista.length === 0 ? <Vazio>Nenhum pedido por aqui.</Vazio> : (
        <ul className="space-y-2">
          {lista.map((s) => (
            <li key={s.id} className="card space-y-2 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold">#{s.numero} · {s.rotuloTipo}{s.alvo ? <span className="font-normal"> — {s.alvo}</span> : null}</p>
                  {s.tipo === "ADICIONAR_FORNECEDOR" && s.dados?.phone && <p className="text-[#71717A]">Telefone: {s.dados.phone}</p>}
                  <p className="text-[#71717A]">Motivo: {s.motivo}</p>
                  <p className="text-[#71717A]">Pedido por {s.pedidoPor} em {horaBR(s.criadoEm)}</p>
                  {s.status === "APROVADA" && s.resultado && <p className="text-green-800">{s.resultado}</p>}
                  {s.status === "RECUSADA" && <p className="text-red-800">Recusado por {s.resolvidoPor}{s.resolucao ? `: ${s.resolucao}` : ""}</p>}
                </div>
                <Selo cor={COR[s.status] ?? ""}>{ROTULO[s.status] ?? s.status}</Selo>
              </div>
              {s.status === "PENDENTE" && (
                <div className="flex flex-wrap gap-2">
                  {admin && s.tipo === "EXCLUIR_ITEM" && <><button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void resolver(s, true, "APAGAR_TUDO")}>Aprovar: excluir de vez</button><button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => void resolver(s, true, "DESATIVAR")}>Aprovar: só desativar</button><button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => void resolver(s, false)}>Recusar</button></>}
                  {admin && s.tipo !== "EXCLUIR_ITEM" && <><button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void resolver(s, true)}>Aprovar e executar</button><button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => void resolver(s, false)}>Recusar</button></>}
                  {!admin && <button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => void cancelar(s)}>Cancelar meu pedido</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Alvo = { id: string; nome: string };
const TIPOS_ESCOLHA: [string, string][] = [
  ["ADICIONAR_LOCAL", "Adicionar um local (ex.: Freezer 2)"], ["ADICIONAR_FORNECEDOR", "Adicionar um fornecedor"],
  ["EXCLUIR_ITEM", "Excluir um produto"], ["EXCLUIR_LOCAL", "Excluir um local"], ["EXCLUIR_FORNECEDOR", "Excluir um fornecedor"], ["OUTRO", "Outro pedido (escreva abaixo)"],
];

function NovoPedido({ gestor, onEnviado }: { gestor: boolean; onEnviado: (t: string) => void }) {
  const { admin } = useNivel();
  const [tipo, setTipo] = useState("ADICIONAR_LOCAL");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [alvo, setAlvo] = useState("");
  const [motivo, setMotivo] = useState("");
  const [opcoes, setOpcoes] = useState<Alvo[]>([]);
  const [busca, setBusca] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    setAlvo(""); setOpcoes([]);
    if (tipo === "EXCLUIR_LOCAL") void api<{ locais: { id: string; name: string }[] }>("locais").then((r) => r.ok && setOpcoes(r.data.locais.map((l) => ({ id: l.id, nome: l.name }))));
    if (tipo === "EXCLUIR_FORNECEDOR") void api<{ fornecedores: { id: string; name: string }[] }>("fornecedores").then((r) => r.ok && setOpcoes(r.data.fornecedores.map((l) => ({ id: l.id, nome: l.name }))));
  }, [tipo]);
  useEffect(() => {
    if (tipo !== "EXCLUIR_ITEM" || busca.trim().length < 2) return;
    const t = setTimeout(() => { void api<{ itens: { id: string; name: string; internalCode: string }[] }>(`itens?q=${encodeURIComponent(busca.trim())}&limite=15&ativo=TODOS`).then((r) => r.ok && setOpcoes(r.data.itens.map((i) => ({ id: i.id, nome: `${i.name} (${i.internalCode})` })))); }, 250);
    return () => clearTimeout(t);
  }, [busca, tipo]);

  const adicionar = tipo.startsWith("ADICIONAR_");
  const diretoGestor = adicionar && gestor;
  async function enviar() {
    setErro(null); setOcupado(true);
    const corpo = { kind: tipo, targetId: adicionar || tipo === "OUTRO" ? null : alvo, payload: adicionar ? { name: nome, ...(tipo === "ADICIONAR_FORNECEDOR" && telefone ? { phone: telefone } : {}) } : null, reason: motivo };
    const r = await api<{ executado: boolean; resultado: string | null; numero: number }>("solicitacoes", { corpo });
    setOcupado(false);
    if (!r.ok) { setErro(r.message); return; }
    onEnviado(r.data.executado ? (r.data.resultado ?? "Feito.") : `Pedido #${r.data.numero} enviado. A Administração vai analisar.`);
  }
  const pronto = motivo.trim().length >= 3 && (adicionar ? nome.trim().length >= 2 : tipo === "OUTRO" ? true : !!alvo);
  return (
    <div className="card space-y-3">
      <label className="block"><span className="field-label">O que você precisa?</span>
        <select className="field-input" value={tipo} onChange={(e) => setTipo(e.target.value)}>{TIPOS_ESCOLHA.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      {adicionar && <label className="block"><span className="field-label">{tipo === "ADICIONAR_LOCAL" ? "Nome do local" : "Nome do fornecedor"}</span><input className="field-input" value={nome} onChange={(e) => setNome(e.target.value)} /></label>}
      {tipo === "ADICIONAR_FORNECEDOR" && <label className="block"><span className="field-label">Telefone / WhatsApp (opcional)</span><input className="field-input" inputMode="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} /></label>}
      {tipo === "EXCLUIR_ITEM" && <label className="block"><span className="field-label">Qual produto? (digite para buscar)</span><input className="field-input" value={busca} onChange={(e) => { setBusca(e.target.value); setAlvo(""); }} />
        <select className="field-input mt-2" value={alvo} onChange={(e) => setAlvo(e.target.value)} size={Math.min(Math.max(opcoes.length, 2), 6)}>{opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select></label>}
      {(tipo === "EXCLUIR_LOCAL" || tipo === "EXCLUIR_FORNECEDOR") && <label className="block"><span className="field-label">Qual?</span><select className="field-input" value={alvo} onChange={(e) => setAlvo(e.target.value)}><option value="">Escolha…</option>{opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select></label>}
      <label className="block"><span className="field-label">{tipo === "OUTRO" ? "O que você precisa? (explique)" : "Motivo"}</span><textarea className="field-input" rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder={adicionar ? "ex.: chegou um freezer novo" : "ex.: cadastrado em duplicidade"} /></label>
      {diretoGestor && <p className="text-xs text-[#71717A]">Como Gestor, isso é criado na hora (fica registrado com o motivo).</p>}
      {tipo.startsWith("EXCLUIR_") && !admin && <p className="text-xs text-[#71717A]">Para excluir pedidos, notas, contagens, transferências, produções e receitas, abra a própria tela e use “Pedir exclusão” ao lado do item.</p>}
      <Erro>{erro}</Erro>
      <button className="btn-primary" disabled={!pronto || ocupado} onClick={() => void enviar()}>{ocupado ? "Enviando…" : diretoGestor ? "Criar" : admin && tipo.startsWith("EXCLUIR_") ? "Excluir" : "Enviar pedido"}</button>
    </div>
  );
}
