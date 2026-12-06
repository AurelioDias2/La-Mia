"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { signOut } from "next-auth/react";
import { Bell, Bike, CakeSlice, ClipboardList, House, LogOut, PanelLeftClose, PanelLeftOpen, Printer, Settings, ShieldCheck } from "lucide-react";
import { cx } from "@/components/enc/ui";

type Item = { href: string; rotulo: string; icone: ReactNode; ativo: (p: string) => boolean };

export function Shell({ nome, nivel, temDelivery, children }: { nome: string; nivel: "ADMIN" | "RESPONSAVEL" | "OPERACIONAL"; temDelivery: boolean; children: ReactNode }) {
  const path = usePathname() ?? "";
  const [recolhido, setRecolhido] = useState(false);
  const [alertas, setAlertas] = useState<{ total: number; altas: number } | null>(null);

  useEffect(() => { setRecolhido(localStorage.getItem("enc-menu-recolhido") === "1"); }, []);
  useEffect(() => {
    let vivo = true;
    const carregar = () => fetch("/api/encomendas/pendencias").then((r) => (r.ok ? r.json() : null)).then((d) => { if (vivo && d) setAlertas({ total: d.itens.length, altas: d.itens.filter((x: any) => x.prioridade === "ALTA").length }); }).catch(() => {});
    carregar();
    const t = setInterval(carregar, 60000); // contadores atualizados durante o expediente
    return () => { vivo = false; clearInterval(t); };
  }, [path]);

  const itens: Item[] = [
    { href: "/encomendas/inicio", rotulo: "Início", icone: <House size={20} />, ativo: (p) => p === "/encomendas/inicio" },
    ...(temDelivery ? [{ href: nivel === "ADMIN" ? "/delivery/operacao" : "/delivery", rotulo: "Delivery", icone: <Bike size={20} />, ativo: () => false }] : []),
    { href: "/encomendas", rotulo: "Encomendas", icone: <CakeSlice size={20} />, ativo: (p) => p === "/encomendas" || (p.startsWith("/encomendas/") && !["/encomendas/inicio", "/encomendas/pendencias", "/encomendas/admin", "/encomendas/impressao"].some((x) => p.startsWith(x))) },
    { href: "/encomendas/pendencias", rotulo: "Pendências", icone: <ClipboardList size={20} />, ativo: (p) => p.startsWith("/encomendas/pendencias") },
    { href: "/encomendas/impressao", rotulo: "Imprimir comandas", icone: <Printer size={20} />, ativo: (p) => p.startsWith("/encomendas/impressao") },
  ];
  const adm: Item[] = nivel === "ADMIN" ? [
    { href: "/encomendas/admin?aba=autorizacoes", rotulo: "Aprovações", icone: <ShieldCheck size={20} />, ativo: () => false },
    { href: "/encomendas/admin", rotulo: "Configurações", icone: <Settings size={20} />, ativo: (p) => p.startsWith("/encomendas/admin") },
  ] : [];

  const Link1 = ({ i, compacto }: { i: Item; compacto?: boolean }) => (
    <Link href={i.href} title={i.rotulo} className={cx("relative flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition", i.ativo(path) ? "bg-[#651D35]/10 text-[#651D35]" : "text-[#20232B] hover:bg-[#F7F8FA]", compacto && "justify-center")}>
      {i.icone}
      {!compacto && <span>{i.rotulo}</span>}
      {i.rotulo === "Pendências" && alertas && alertas.total > 0 && (
        <span className={cx("ml-auto rounded-full px-2 py-0.5 text-xs font-semibold text-white", alertas.altas > 0 ? "bg-red-600" : "bg-[#651D35]", compacto && "absolute -right-1 -top-1 ml-0 px-1.5")}>{alertas.total}</span>
      )}
    </Link>
  );

  return (
    <div className="min-h-screen bg-[#F7F8FA] font-[family-name:var(--font-inter)] text-[#20232B] [&_h1]:font-[family-name:var(--font-inter)] [&_h2]:font-[family-name:var(--font-inter)] [&_h3]:font-[family-name:var(--font-inter)]" style={{ fontFamily: "var(--font-inter), system-ui, sans-serif" }}>
      {/* menu lateral retrátil (computador) */}
      <aside className={cx("fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-[#E5E7EB] bg-white p-3 transition-[width] md:flex", recolhido ? "w-[72px]" : "w-60")}>
        <div className={cx("mb-4 flex items-center gap-2 px-2 pt-1", recolhido && "justify-center px-0")}>
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#651D35] text-base font-bold text-white">L</span>
          {!recolhido && <div className="leading-tight"><p className="text-sm font-semibold">La Mia</p><p className="text-xs text-gray-500">{nivel === "ADMIN" ? "Administração" : "Operacional"}</p></div>}
        </div>
        <nav className="flex-1 space-y-1" aria-label="Menu principal">
          {itens.map((i) => <Link1 key={i.href} i={i} compacto={recolhido} />)}
          {adm.length > 0 && <div className="my-2 border-t border-[#E5E7EB]" />}
          {adm.map((i) => <Link1 key={i.href} i={i} compacto={recolhido} />)}
        </nav>
        <div className="space-y-1 border-t border-[#E5E7EB] pt-2">
          {!recolhido && <p className="truncate px-3 text-xs text-gray-500">{nome}</p>}
          <button type="button" onClick={() => signOut({ callbackUrl: "/" })} className={cx("flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-gray-600 hover:bg-[#F7F8FA]", recolhido && "justify-center")} title="Sair"><LogOut size={20} />{!recolhido && "Sair"}</button>
          <button type="button" onClick={() => { const n = !recolhido; setRecolhido(n); localStorage.setItem("enc-menu-recolhido", n ? "1" : "0"); }} className={cx("flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-gray-600 hover:bg-[#F7F8FA]", recolhido && "justify-center")} aria-label={recolhido ? "Expandir menu" : "Recolher menu"}>
            {recolhido ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}{!recolhido && "Recolher menu"}
          </button>
        </div>
      </aside>

      <div className={cx("transition-[padding]", recolhido ? "md:pl-[72px]" : "md:pl-60")}>
        {/* barra superior (celular) */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[#E5E7EB] bg-white px-4 py-2 md:hidden">
          <div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#651D35] text-sm font-bold text-white">L</span><span className="text-sm font-semibold">La Mia</span></div>
          <div className="flex items-center gap-1">
            <Link href="/encomendas/pendencias" className="relative flex h-11 w-11 items-center justify-center rounded-lg" aria-label="Pendências"><Bell size={20} />{alertas && alertas.total > 0 && <span className="absolute right-1 top-1 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{alertas.total}</span>}</Link>
            <button type="button" onClick={() => signOut({ callbackUrl: "/" })} className="flex h-11 w-11 items-center justify-center rounded-lg" aria-label="Sair"><LogOut size={20} /></button>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 pb-28 pt-4 md:px-6 md:pb-10 md:pt-6">{children}</main>
      </div>

      {/* menu inferior fixo (celular) */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-[#E5E7EB] bg-white md:hidden" aria-label="Menu principal">
        {itens.slice(0, 4).map((i) => (
          <Link key={i.href} href={i.href} className={cx("relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium", i.ativo(path) ? "text-[#651D35]" : "text-gray-600")}>
            {i.icone}{i.rotulo}
            {i.rotulo === "Pendências" && alertas && alertas.total > 0 && <span className="absolute right-4 top-1 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{alertas.total}</span>}
          </Link>
        ))}
      </nav>
    </div>
  );
}
