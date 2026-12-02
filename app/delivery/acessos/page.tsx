"use client";

import { confirmarAcao, avisar } from "@/lib/dialogo";
import { useEffect, useState } from "react";

type Acesso = { id: string; username: string; status: "ATIVO" | "INATIVO" | "PENDENTE" | "RECUSADO"; deliveryAccess: "OPERACIONAL" | "RESPONSAVEL" | null; createdAt: string };

export default function AcessosPage() {
  const [lista, setLista] = useState<Acesso[] | null | undefined>(undefined);
  const [nome, setNome] = useState("");
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [nivel, setNivel] = useState<"OPERACIONAL" | "RESPONSAVEL">("OPERACIONAL");
  const [novo, setNovo] = useState<{ username: string; senha: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiado, setCopiado] = useState(false);

  async function load() {
    const res = await fetch("/api/delivery/acessos");
    setLista(res.ok ? await res.json() : null);
  }
  useEffect(() => { load(); }, []);

  async function criar() {
    if (busy) return;
    setBusy(true); setErro(null);
    const res = await fetch("/api/delivery/acessos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nome, usuario, senha, level: nivel }) });
    setBusy(false);
    const d = await res.json().catch(() => null);
    if (!res.ok) return setErro(d?.message ?? "Não foi possível criar.");
    setNovo({ username: d.username, senha: d.senha });
    setNome(""); setUsuario(""); setSenha("");
    load();
  }

  async function agir(id: string, body: object) {
    const res = await fetch(`/api/delivery/acessos/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => null);
    if (!res.ok) { void avisar(d?.message ?? "Não foi possível concluir."); return; }
    if (d?.senha) setNovo({ username: d.username, senha: d.senha });
    load();
  }

  async function copiar(t: string) {
    try { await navigator.clipboard.writeText(t); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } catch { /* sem permissão: ela copia à mão */ }
  }

  if (lista === undefined) return <p className="text-carvao-500">Carregando…</p>;
  if (lista === null) return <div className="card"><p className="text-sm text-carvao-700">Só a Administração cria logins do Delivery.</p></div>;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Logins do Delivery</h1>
        <p className="text-sm text-carvao-500">Cria um usuário e uma senha só para o pessoal do Delivery (sem precisar de cadastro de funcionário). Eles entram direto no Delivery.</p>
      </div>

      {novo && (
        <div className="card space-y-2 border-oliva-500">
          <p className="text-sm font-semibold text-carvao-900">Pronto! Passe estes dados para a pessoa:</p>
          <p className="rounded-card bg-crosta-50 p-3 font-mono text-base text-carvao-900">Usuário: {novo.username}<br />Senha: {novo.senha}</p>
          <p className="text-xs text-vinho-500">A senha aparece só agora e não fica guardada. Se perder, é só gerar uma nova.</p>
          <div className="flex gap-2">
            <button onClick={() => copiar(`Usuário: ${novo.username}\nSenha: ${novo.senha}`)} className="btn-secondary flex-1 text-sm">{copiado ? "Copiado!" : "Copiar"}</button>
            <button onClick={() => setNovo(null)} className="btn-secondary flex-1 text-sm">Já anotei</button>
          </div>
        </div>
      )}

      <div className="card space-y-2">
        <p className="text-sm font-semibold text-carvao-900">Criar login novo</p>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="field-label">Usuário (opcional)</label><input className="field-input" value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="Ex: Delivery" autoCapitalize="none" /></div>
          <div><label className="field-label">Senha (opcional)</label><input className="field-input" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Mín. 6 caracteres" /></div>
        </div>
        <p className="-mt-1 text-xs text-carvao-500">Deixe os dois vazios e o sistema inventa. Se escolher, evite senha fácil de adivinhar (como 123456): o Delivery mexe com dinheiro.</p>
        <div>
          <label className="field-label">Nome da pessoa (opcional, só pra gerar o usuário)</label>
          <input className="field-input" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex: Ana — deixe vazio e eu invento" />
          <p className="mt-1 text-xs text-carvao-500">Um login por pessoa é melhor: assim o sistema sabe quem lançou cada coisa.</p>
        </div>
        <div>
          <label className="field-label">O que pode fazer</label>
          <select className="field-input" value={nivel} onChange={(e) => setNivel(e.target.value as "OPERACIONAL" | "RESPONSAVEL")}>
            <option value="OPERACIONAL">Operacional (lançar entregas, caixa, fechamento)</option>
            <option value="RESPONSAVEL">Responsável (também vê Análises e Pagamentos)</option>
          </select>
        </div>
        {erro && <p className="text-sm text-vinho-500">{erro}</p>}
        <button onClick={criar} disabled={busy} className="btn-primary w-full">{busy ? "Criando…" : "Criar login e senha"}</button>
      </div>

      <div className="space-y-2">
        {lista.length === 0 && <p className="text-sm text-carvao-500">Nenhum login do Delivery criado ainda.</p>}
        {lista.map((a) => (
          <div key={a.id} className={`card ${a.status === "ATIVO" ? "" : "opacity-60"}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-carvao-900">{a.username}</p>
                <p className="text-xs text-carvao-500">{a.deliveryAccess === "RESPONSAVEL" ? "Responsável" : "Operacional"}{a.status !== "ATIVO" && " · Desativado"}</p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-xs font-semibold">
              <button onClick={async () => { if (await confirmarAcao(`Gerar nova senha para ${a.username}? A antiga deixa de funcionar.`)) agir(a.id, { action: "NOVA_SENHA" }); }} className="text-carvao-700 hover:underline">Nova senha</button>
              <button onClick={() => agir(a.id, { action: "ALTERAR", level: a.deliveryAccess === "RESPONSAVEL" ? "OPERACIONAL" : "RESPONSAVEL" })} className="text-carvao-700 hover:underline">
                Tornar {a.deliveryAccess === "RESPONSAVEL" ? "operacional" : "responsável"}
              </button>
              <button onClick={() => agir(a.id, { action: "ALTERAR", status: a.status === "ATIVO" ? "INATIVO" : "ATIVO" })} className="text-vinho-500 hover:underline">{a.status === "ATIVO" ? "Desativar" : "Reativar"}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
