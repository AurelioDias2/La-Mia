import { encomendasAtivo } from "@/lib/modulos";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireDelivery } from "@/lib/session";
import { SignOutButton } from "@/components/SignOutButton";
import { prisma } from "@/lib/prisma";
import { DialogoHost } from "@/components/DialogoHost";

const nav = [
  { href: "/delivery", label: "Painel" },
  { href: "/delivery/checklist", label: "Checklist do dia" },
  { href: "/delivery/entregas", label: "Entregas" },
  { href: "/delivery/ocorrencias", label: "Pedido errado" },
  { href: "/delivery/reclamacoes", label: "Reclamações" },
  { href: "/delivery/caixa", label: "Caixa" },
  { href: "/delivery/fechamento", label: "Fechamento" },
  { href: "/delivery/relatorio", label: "Relatório do motoboy" },
  { href: "/delivery/maquininhas", label: "Maquininhas" },
  { href: "/delivery/motoboys", label: "Motoboys" },
  { href: "/delivery/bairros", label: "Bairros e taxas" },
];

export default async function DeliveryLayout({ children }: { children: React.ReactNode }) {
  // Confere no banco a cada acesso: liberar/tirar o acesso vale na hora.
  const { session, level, error } = await requireDelivery();
  if (error) redirect("/modulos");

  // Administração vê quantos pedidos de correção estão esperando resposta.
  const pendentes = level === "ADMIN" ? await prisma.deliveryChangeRequest.count({ where: { status: "PENDENTE" } }) : 0;
  // Motoboys devendo dinheiro, maquininha, comanda ou fechamento (todos veem: a equipe também cobra).
  const aCobrar = await prisma.motoboyPendency.count({ where: { status: "ABERTA" } });

  // Delivery e Encomendas compartilham a sessão: quem tem acesso às Encomendas ganha o atalho no cabeçalho.
  const eu = level === "ADMIN" ? null : await prisma.user.findUnique({ where: { id: session!.user.id }, select: { ordersAccess: true } });
  const temEncomendas = encomendasAtivo() && (level === "ADMIN" || !!eu?.ordersAccess);

  return (
    <div className="min-h-screen bg-crosta-50">
      <header className="border-b border-carvao-100 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="font-display text-xs italic text-crosta-500">La Mia Dolce Vita</p>
            <h2 className="font-display text-lg font-semibold leading-tight text-vinho-500">Delivery</h2>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="hidden text-carvao-500 sm:inline">{session!.user.name}</span>
            {temEncomendas && (
              <Link href="/encomendas" className="font-semibold text-vinho-500 hover:underline">
                Encomendas
              </Link>
            )}
            {(session!.user.role === "DIRETOR_ADMIN" || session!.user.employeeId) && (
              <Link href="/modulos" className="font-semibold text-vinho-500 hover:underline">
                Trocar módulo
              </Link>
            )}
          </div>
        </div>
        <nav className="mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4 pb-3">
          {[
            ...(temEncomendas ? [{ href: "/encomendas/nova", label: "➕ Registrar encomenda", destaque: true }] : []),
            ...(level === "ADMIN" ? [{ href: "/delivery/operacao", label: "Operação de hoje" }, { href: "/delivery/relatorio-dia", label: "Relatório do dia" }] : []),
            ...nav,
            { href: "/delivery/pendencias", label: aCobrar > 0 ? `Cobrar motoboys (${aCobrar})` : "Cobrar motoboys" },
            { href: "/delivery/solicitacoes", label: pendentes > 0 ? `Solicitações (${pendentes})` : "Solicitações" },
            ...(level === "ADMIN" || level === "RESPONSAVEL" ? [{ href: "/delivery/pagamentos", label: "Pagamentos" }, { href: "/delivery/analises", label: "Análises" }, { href: "/delivery/dias", label: "Dias enviados" }, { href: "/delivery/valores-do-dia", label: "Valores por dia" }] : []),
            ...(level === "ADMIN" ? [{ href: "/delivery/fotos", label: "Conferir fotos" }, { href: "/delivery/acessos", label: "Logins" }] : []),
          ].map((n: { href: string; label: string; destaque?: boolean }) => (
            <Link
              key={n.href}
              href={n.href}
              className={n.destaque ? "whitespace-nowrap rounded-full border border-vinho-500 bg-vinho-500 px-3 py-1 text-xs font-semibold text-white hover:bg-vinho-600" : "whitespace-nowrap rounded-full border border-carvao-100 bg-white px-3 py-1 text-xs font-semibold text-carvao-700 hover:bg-crosta-100"}
            >
              {n.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
      <DialogoHost />
      <div className="mx-auto max-w-3xl px-4 pb-10">
        <SignOutButton />
      </div>
    </div>
  );
}
