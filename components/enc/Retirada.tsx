"use client";

import { useState } from "react";
import { Alerta, Btn, Card, Carregando, Painel, Vazio, chamar, inputCls } from "@/components/enc/ui";
import { CartaoEncomenda, type Linha } from "@/components/enc/CartaoEncomenda";
import { DetalheEncomenda } from "@/components/enc/DetalheEncomenda";

export function Retirada() {
  const [q, setQ] = useState("");
  const [itens, setItens] = useState<Linha[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);

  async function buscar() {
    setBuscando(true); setErro(null);
    const r = await chamar(`/api/encomendas/retirada?q=${encodeURIComponent(q.trim())}`);
    setBuscando(false);
    if (!r.ok) { setItens(null); return setErro(r.erro); }
    setItens(r.dados.itens);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Retirada</h1>
      <Card className="space-y-3">
        <p className="text-sm text-gray-600">Procure pelo <b>nome</b>, <b>telefone</b>, <b>número</b> da encomenda ou <b>palavra-chave</b> que o cliente falou.</p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); buscar(); }}>
          <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ex.: Maria, 99999, 142 ou Girassol" aria-label="Buscar encomenda para retirada" autoFocus />
          <Btn type="submit" variante="primario" disabled={buscando || q.trim().length < 2}>{buscando ? "Buscando…" : "Buscar"}</Btn>
        </form>
      </Card>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {buscando && <Carregando />}
      {itens && !buscando && (itens.length === 0 ? <Vazio titulo="Nenhuma encomenda encontrada">Confira a grafia ou tente o telefone. Se o cliente diz que fez a encomenda e ela não aparece, não entregue: chame a Administração.</Vazio> : (
        <div className="space-y-2">{itens.map((e) => <CartaoEncomenda key={e.id} e={e} mostrarData onAbrir={() => setAberto(e.id)} />)}</div>
      ))}
      <Alerta tipo="info" titulo="Antes de entregar">Confira a palavra-chave e o saldo. Encomenda com saldo só sai com o pagamento registrado ou autorização da Administração.</Alerta>
      <Painel aberto={!!aberto} onFechar={() => setAberto(null)} titulo="Retirada da encomenda">{aberto && <DetalheEncomenda id={aberto} onMudou={buscar} onFechar={() => setAberto(null)} />}</Painel>
    </div>
  );
}
