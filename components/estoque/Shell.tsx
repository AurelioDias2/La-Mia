"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import {
  ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Bell, Scale, ChefHat, ChevronsLeft, ChevronsRight, ClipboardCheck, ClipboardList, FileText, History, House, Inbox, LayoutDashboard, LogOut, Menu, Search, Settings, ShoppingCart, Tag, TrendingDown, Wrench, X, ChartColumn,
} from "lucide-react";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { api } from "@/components/estoque/util";

type Nivel = "ADMIN" | "GESTOR" | "PRODUCAO" | "OPERADOR";
const ROTULO: Record<Nivel, string> = { ADMIN: "Administração", GESTOR: "Gestor", PRODUCAO: "Produção", OPERADOR: "Operador" };
const ORDEM: Record<Nivel, number> = { OPERADOR: 1, PRODUCAO: 2, GESTOR: 3, ADMIN: 4 };

type Grupo = { titulo: string; itens: { href: string; rotulo: string; icone: React.ComponentType<{ className?: string }>; minimo?: Nivel }[] };
const MENU: Grupo[] = [
  { titulo: "", itens: [{ href: "/estoque", rotulo: "Início", icone: House }] },
  {
    titulo: "Operação",
    itens: [
      { href: "/estoque/notas", rotulo: "Notas fiscais", icone: FileText },
      { href: "/estoque/movimentar?aba=entrada", rotulo: "Entrada", icone: ArrowDownToLine },
      { href: "/estoque/movimentar?aba=saida", rotulo: "Saída", icone: ArrowUpFromLine },
      { href: "/estoque/baixa-diaria", rotulo: "Baixa diária", icone: ClipboardCheck },
      { href: "/estoque/perdas", rotulo: "Perdas", icone: TrendingDown },
      { href: "/estoque/movimentacoes", rotulo: "Minhas movimentações", icone: History },
    ],
  },
  {
    titulo: "Estoque",
    itens: [
      { href: "/estoque/itens", rotulo: "Consulta de estoque", icone: Search },
      { href: "/estoque/etiquetas", rotulo: "Etiquetas", icone: Tag },
      { href: "/estoque/inventario", rotulo: "Inventário", icone: ClipboardList },
      { href: "/estoque/transferencias", rotulo: "Transferências", icone: ArrowLeftRight },
    ],
  },
  {
    titulo: "Produção e compras",
    itens: [
      { href: "/estoque/producao", rotulo: "Produção", icone: ChefHat },
      { href: "/estoque/compras", rotulo: "Compras", icone: ShoppingCart },
      { href: "/estoque/cotacoes", rotulo: "Cotações", icone: Scale, minimo: "GESTOR" },
    ],
  },
  {
    titulo: "Gestão",
    itens: [
      { href: "/estoque/painel", rotulo: "Painel", icone: LayoutDashboard, minimo: "GESTOR" },
      { href: "/estoque/correcoes", rotulo: "Correções", icone: Wrench },
      { href: "/estoque/solicitacoes", rotulo: "Solicitações", icone: Inbox },
      { href: "/estoque/relatorios", rotulo: "Relatórios", icone: ChartColumn },
      { href: "/estoque/ajustes", rotulo: "Ajustes", icone: Settings, minimo: "GESTOR" },
    ],
  },
];

const ativo = (path: string, href: string) => {
  const base = href.split("?")[0];
  return base === "/estoque" ? path === "/estoque" : path === base || path.startsWith(base + "/");
};

/** Moldura do Estoque: menu lateral recolhível (computador), menu compacto (celular), busca global, notificações e perfil. */
export function Shell({ nome, nivel, children }: { nome: string; nivel: Nivel; children: React.ReactNode }) {
  const path = usePathname() ?? "/estoque";
  const router = useRouter();
  const [recolhido, setRecolhido] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [perfil, setPerfil] = useState(false);
  const [naoLidas, setNaoLidas] = useState(0);

  useEffect(() => { setRecolhido(localStorage.getItem("estoque-menu") === "recolhido"); }, []);
  useEffect(() => { setAberto(false); setPerfil(false); }, [path]);
  useEffect(() => {
    let vivo = true;
    const carregar = async () => { const r = await api<{ naoLidas: number }>("notificacoes"); if (vivo && r.ok) setNaoLidas(r.data.naoLidas); };
    void carregar();
    const t = setInterval(carregar, 60000);
    return () => { vivo = false; clearInterval(t); };
  }, [path]);

  const alternar = () => setRecolhido((v) => { localStorage.setItem("estoque-menu", v ? "aberto" : "recolhido"); return !v; });
  const grupos = MENU.map((g) => ({ ...g, itens: g.itens.filter((i) => !i.minimo || ORDEM[nivel] >= ORDEM[i.minimo]) })).filter((g) => g.itens.length);

  const lista = (compacto: boolean) => (
    <nav className="flex-1 space-y-4 overflow-y-auto px-2 py-3" aria-label="Menu do Estoque">
      {grupos.map((g, gi) => (
        <div key={gi}>
          {g.titulo && !compacto && <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#71717A]">{g.titulo}</p>}
          {g.titulo && compacto && gi > 0 && <div className="mx-3 my-2 border-t border-[#E4E4E7]" />}
          <ul className="space-y-0.5">
            {g.itens.map((i) => {
              const Icone = i.icone;
              const on = ativo(path, i.href);
              return (
                <li key={i.href}>
                  <Link href={i.href} title={i.rotulo} aria-current={on ? "page" : undefined}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${on ? "bg-[#722F37] text-white" : "text-[#18181B] hover:bg-[#F1F1F4]"} ${compacto ? "justify-center px-2" : ""}`}>
                    <Icone className="h-[18px] w-[18px] shrink-0" />
                    {!compacto && <span className="truncate">{i.rotulo}</span>}
                    {compacto && <span className="sr-only">{i.rotulo}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-[#18181B]" style={{ fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif" }}>
      {/* Menu lateral (computador) */}
      <aside className={`fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-[#E4E4E7] bg-white transition-all lg:flex ${recolhido ? "w-[68px]" : "w-60"}`}>
        <div className={`flex h-14 items-center border-b border-[#E4E4E7] ${recolhido ? "justify-center" : "justify-between px-4"}`}>
          {!recolhido && <div><p className="text-[11px] italic text-[#71717A]">La Mia Dolce Vita</p><p className="text-base font-semibold leading-tight text-[#722F37]">Estoque</p></div>}
          <button onClick={alternar} className="rounded-lg p-2 text-[#71717A] hover:bg-[#F1F1F4]" aria-label={recolhido ? "Abrir menu" : "Recolher menu"}>
            {recolhido ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          </button>
        </div>
        {lista(recolhido)}
      </aside>

      {/* Menu (celular) */}
      {aberto && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setAberto(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col bg-white shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-[#E4E4E7] px-4">
              <p className="text-base font-semibold text-[#722F37]">Estoque</p>
              <button onClick={() => setAberto(false)} className="rounded-lg p-2 text-[#71717A]" aria-label="Fechar menu"><X className="h-5 w-5" /></button>
            </div>
            {lista(false)}
          </aside>
        </div>
      )}

      <div className={`transition-all ${recolhido ? "lg:pl-[68px]" : "lg:pl-60"}`}>
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-[#E4E4E7] bg-white/95 px-3 backdrop-blur sm:gap-3 sm:px-5">
          <button onClick={() => setAberto(true)} className="rounded-lg p-2 text-[#18181B] hover:bg-[#F1F1F4] lg:hidden" aria-label="Abrir menu"><Menu className="h-5 w-5" /></button>
          <div className="min-w-0 flex-1 max-w-xl">
            <BuscaItem compacta placeholder="Buscar item, código ou lote" onEscolher={(i) => router.push(`/estoque/itens/${i.id}`)} onCodigoNovo={(c) => router.push(`/estoque/itens/novo?codigo=${encodeURIComponent(c)}`)} />
          </div>
          <Link href="/estoque/notificacoes" className="relative rounded-lg p-2 text-[#18181B] hover:bg-[#F1F1F4]" aria-label={`Notificações${naoLidas ? `: ${naoLidas} não lidas` : ""}`}>
            <Bell className="h-5 w-5" />
            {naoLidas > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-[#722F37] px-1 text-center text-[10px] font-bold leading-[18px] text-white">{naoLidas > 99 ? "99+" : naoLidas}</span>}
          </Link>
          <div className="relative">
            <button onClick={() => setPerfil((v) => !v)} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[#F1F1F4]" aria-haspopup="menu" aria-expanded={perfil}>
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#722F37] text-sm font-semibold text-white">{nome.slice(0, 1).toUpperCase()}</span>
              <span className="hidden leading-tight sm:block"><span className="block text-sm font-medium">{nome}</span><span className="block text-[11px] text-[#71717A]">{ROTULO[nivel]}</span></span>
            </button>
            {perfil && (
              <div role="menu" className="absolute right-0 mt-1 w-52 rounded-xl border border-[#E4E4E7] bg-white p-1 shadow-lg">
                <p className="px-3 py-2 text-xs text-[#71717A]">{nome} · {ROTULO[nivel]}</p>
                <Link href="/modulos" role="menuitem" className="block rounded-lg px-3 py-2 text-sm hover:bg-[#F1F1F4]">Trocar módulo</Link>
                {nivel !== "ADMIN" && <Link href="/trocar-senha" role="menuitem" className="block rounded-lg px-3 py-2 text-sm hover:bg-[#F1F1F4]">Trocar minha senha</Link>}
                <button role="menuitem" onClick={() => signOut({ callbackUrl: "/" })} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-[#F1F1F4]"><LogOut className="h-4 w-4" />Sair</button>
              </div>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-3 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
