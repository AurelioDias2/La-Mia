"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";

/** Troca de senha de quem entrou com a senha temporária (e de quem quiser trocar a sua). */
export default function TrocarSenha() {
  const router = useRouter();
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [repete, setRepete] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (nova !== repete) { setErro("As duas senhas novas não são iguais."); return; }
    setEnviando(true);
    const r = await fetch("/api/estoque/minha-senha", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ atual, nova }) });
    const j = await r.json().catch(() => ({}));
    setEnviando(false);
    if (!r.ok) { setErro(j.message ?? (r.status === 401 ? "Entre no site primeiro." : "Não foi possível trocar a senha.")); return; }
    setOk(true);
    setTimeout(() => router.push("/modulos"), 1200);
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-crosta-50 px-6 py-12">
      <form onSubmit={salvar} className="card w-full max-w-sm space-y-4">
        <h1 className="font-display text-2xl font-semibold text-vinho-500">Troque sua senha</h1>
        <p className="text-sm text-carvao-700">Escolha uma senha só sua. Use pelo menos 8 caracteres e algo que os outros não adivinhem.</p>
        {ok ? <p className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm font-semibold text-green-800">Senha trocada! Entrando…</p> : (
          <>
            <label className="block"><span className="field-label">Senha de agora (a que você recebeu)</span><input className="field-input" type="password" autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} /></label>
            <label className="block"><span className="field-label">Senha nova</span><input className="field-input" type="password" autoComplete="new-password" value={nova} onChange={(e) => setNova(e.target.value)} /></label>
            <label className="block"><span className="field-label">Repita a senha nova</span><input className="field-input" type="password" autoComplete="new-password" value={repete} onChange={(e) => setRepete(e.target.value)} /></label>
            {erro && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{erro}</p>}
            <button className="btn-primary w-full" disabled={enviando || !atual || !nova || !repete}>{enviando ? "Salvando…" : "Trocar senha"}</button>
          </>
        )}
        <div className="flex justify-between text-sm"><Link href="/modulos" className="font-semibold text-vinho-500 hover:underline">← Voltar</Link><button type="button" onClick={() => signOut({ callbackUrl: "/" })} className="text-carvao-500 hover:underline">Sair</button></div>
      </form>
    </main>
  );
}
