"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { SignOutButton } from "@/components/SignOutButton";

const navItems = [
  { href: "/admin", label: "Início" },
  { href: "/delivery", label: "Delivery" },
  { href: "/delivery/fotos", label: "Fotos do Delivery" },
  { href: "/admin/funcionarios", label: "Funcionários" },
  { href: "/admin/solicitacoes", label: "Solicitações" },
  { href: "/admin/calendario", label: "Calendário" },
  { href: "/admin/creditos", label: "Créditos" },
  { href: "/admin/folga-semanal", label: "Folga semanal" },
  { href: "/admin/sorteio-pronta-entrega", label: "Sorteio Pronta Entrega" },
  { href: "/admin/cargos", label: "Cargos" },
  { href: "/admin/lista-folgas", label: "Lista de folgas" },
  { href: "/admin/feriados", label: "Feriados" },
  { href: "/admin/funcoes", label: "Funções" },
  { href: "/admin/historico", label: "Histórico" },
  { href: "/admin/configuracoes", label: "Configurações" },
];

// No celular só cabem uns 4-5 atalhos na barra de baixo — os outros itens
// (Folga semanal, Sorteio Pronta Entrega, Cargos etc.) ficavam inacessíveis
// nela. Agora a barra tem os mais usados + "Mais", que abre um menu com a
// lista completa (igual ao computador).
const ATALHOS_RAPIDOS = 4;

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const [menuAberto, setMenuAberto] = useState(false);
  const pathname = usePathname();

  // Fecha o menu sempre que a rota muda de verdade — mais confiável do que
  // depender só do onClick de cada link (cobre navegação pelo botão
  // voltar do celular também, não só clique).
  useEffect(() => {
    setMenuAberto(false);
  }, [pathname]);

  return (
    <div className="min-h-screen bg-crosta-50 pb-20 md:flex md:pb-0">
      <aside className="hidden w-56 shrink-0 border-r border-carvao-100 bg-white md:block">
        <div className="p-5">
          <p className="font-display text-sm italic text-crosta-500">Painel do Diretor</p>
          <h2 className="font-display text-lg font-semibold text-vinho-500">La Mia Dolce Vita</h2>
        </div>
        <nav className="flex flex-col gap-1 px-3">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-card px-3 py-2 text-sm font-medium text-carvao-700 hover:bg-crosta-100"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="p-3">
          <SignOutButton />
        </div>
      </aside>

      <main className="flex-1 px-4 py-6 md:px-8 md:py-8">{children}</main>

      {/* Navegação inferior no celular (seção 29): atalhos rápidos + "Mais". */}
      <nav className="fixed inset-x-0 bottom-0 z-10 flex justify-around border-t border-carvao-100 bg-white py-2 md:hidden">
        {navItems.slice(0, ATALHOS_RAPIDOS).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="px-2 py-1 text-center text-[11px] font-medium text-carvao-700"
          >
            {item.label}
          </Link>
        ))}
        <button
          type="button"
          onClick={() => setMenuAberto(true)}
          className="px-2 py-1 text-center text-[11px] font-medium text-carvao-700"
        >
          Mais
        </button>
      </nav>

      {menuAberto && (
        <div
          className="fixed inset-0 z-20 flex flex-col justify-end bg-black/40 md:hidden"
          onClick={() => setMenuAberto(false)}
        >
          <div
            className="max-h-[80vh] overflow-y-auto rounded-t-2xl bg-crosta-50 p-4 pb-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="font-display text-lg font-semibold text-vinho-500">Menu</p>
              <button
                type="button"
                onClick={() => setMenuAberto(false)}
                className="text-sm font-semibold text-carvao-500"
              >
                Fechar
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMenuAberto(false)}
                  className="rounded-card border border-carvao-100 bg-white px-3 py-2 text-sm font-medium text-carvao-700"
                >
                  {item.label}
                </Link>
              ))}
            </div>
            <div className="mt-4">
              <SignOutButton />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
