import Link from "next/link";
import { redirect } from "next/navigation";
import { requireEstoque, podeGerir } from "@/lib/estoque-permissoes";
import { SignOutButton } from "@/components/SignOutButton";
import { DialogoHost } from "@/components/DialogoHost";
import { NivelProvider } from "@/components/estoque/NivelContext";

const ROTULO = { ADMIN: "Administração", GESTOR: "Gestor", PRODUCAO: "Produção", OPERADOR: "Operador" } as const;

export default async function EstoqueLayout({ children }: { children: React.ReactNode }) {
  // Confere no banco a cada acesso: liberar/tirar o acesso vale na hora.
  const { session, nivel, error } = await requireEstoque();
  if (error || !session || !nivel) redirect("/modulos");
  const nav = [
    { href: "/estoque", label: "Início" },
    { href: "/estoque/itens", label: "Itens" },
    { href: "/estoque/movimentar", label: "Movimentar" },
    { href: "/estoque/producao", label: "Produção" },
    { href: "/estoque/compras", label: "Compras" },
    { href: "/estoque/inventario", label: "Inventário" },
    { href: "/estoque/relatorios", label: "Relatórios" },
    ...(podeGerir(nivel) ? [{ href: "/estoque/ajustes", label: "Ajustes" }] : []),
  ];
  return (
    <div className="min-h-screen bg-crosta-50">
      <header className="sticky top-0 z-30 border-b border-carvao-100 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="font-display text-xs italic text-crosta-500">La Mia Dolce Vita</p>
            <h2 className="font-display text-lg font-semibold leading-tight text-vinho-500">Estoque</h2>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="hidden text-carvao-500 sm:inline">{session.user.name} · {ROTULO[nivel]}</span>
            <Link href="/modulos" className="font-semibold text-vinho-500 hover:underline">Trocar módulo</Link>
          </div>
        </div>
        <nav className="mx-auto flex max-w-4xl gap-2 overflow-x-auto px-4 pb-3">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="whitespace-nowrap rounded-full border border-carvao-100 bg-white px-3 py-1.5 text-sm font-semibold text-carvao-700 hover:bg-crosta-100">{n.label}</Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-5">
        <NivelProvider nivel={nivel}>{children}</NivelProvider>
      </main>
      <DialogoHost />
      <div className="mx-auto max-w-4xl px-4 pb-10"><SignOutButton /></div>
    </div>
  );
}
