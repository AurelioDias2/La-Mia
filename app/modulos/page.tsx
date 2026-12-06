import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SignOutButton } from "@/components/SignOutButton";
import { encomendasAtivo } from "@/lib/modulos";

// Depois do login: escolher o módulo. Quem só tem um, entra direto nele.
export default async function ModulosPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/");

  const admin = session.user.role === "DIRETOR_ADMIN";
  const folgasHref = admin ? "/admin" : "/funcionario";

  let temDelivery = admin;
  let temEstoque = admin;
  const encAtivo = encomendasAtivo();
  let temEncomendas = admin && encAtivo;
  if (!admin) {
    const u = await prisma.user.findUnique({ where: { id: session.user.id }, select: { deliveryAccess: true, stockAccess: true, ordersAccess: true, status: true } });
    temDelivery = !!u && u.status === "ATIVO" && !!u.deliveryAccess;
    temEstoque = !!u && u.status === "ATIVO" && !!u.stockAccess;
    temEncomendas = encAtivo && !!u && u.status === "ATIVO" && !!u.ordersAccess;
  }
  if (!temDelivery && !temEstoque && !temEncomendas) redirect(folgasHref);
  // A Gestão de Folgas será refeita: por enquanto o foco é Delivery, Encomendas e Estoque. Quem tem um módulo só entra direto nele.
  // Delivery e Encomendas compartilham a mesma sessão e o menu leva de um ao outro; o Estoque é independente.
  if (!admin) {
    const total = [temDelivery, temEstoque, temEncomendas].filter(Boolean).length;
    if (total === 1) redirect(temDelivery ? "/delivery" : temEstoque ? "/estoque" : "/encomendas");
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-crosta-50 px-6 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <p className="mb-1 font-display text-sm italic text-crosta-500">Olá, {session.user.name}</p>
          <h1 className="font-display text-3xl font-semibold leading-tight text-vinho-500">Onde você quer entrar?</h1>
        </div>

        <div className="space-y-3">
          {temDelivery && (
            <Link href={admin ? "/delivery/operacao" : "/delivery"} className="card block transition hover:border-vinho-500">
              <p className="font-display text-xl font-semibold text-vinho-500">Delivery</p>
              <p className="text-sm text-carvao-500">Expediente, motoboys, caixa, entregas e pagamentos.</p>
            </Link>
          )}
          {temEncomendas && (
            <Link href="/encomendas" className="card block transition hover:border-vinho-500">
              <p className="font-display text-xl font-semibold text-vinho-500">Encomendas</p>
              <p className="text-sm text-carvao-500">Cookões, mini cookies e cookies de 65 g: cadastro, pagamentos, cronograma e retirada.</p>
            </Link>
          )}
          {admin && (
            <Link href="/folgas" className="card block transition hover:border-vinho-500">
              <p className="font-display text-xl font-semibold text-vinho-500">Gestão de Folgas 5x2</p>
              <p className="text-sm text-carvao-500">Escala da equipe: 5 dias de trabalho e 2 de folga, montada pelas regras. Só a Administração.</p>
            </Link>
          )}
          {temEstoque && (
            <Link href="/estoque" className="card block transition hover:border-vinho-500">
              <p className="font-display text-xl font-semibold text-vinho-500">Estoque</p>
              <p className="text-sm text-carvao-500">Insumos, embalagens e mercadorias; produção, compras e inventário.</p>
            </Link>
          )}
        </div>


        <div className="mt-6">
          <SignOutButton />
        </div>
      </div>
    </main>
  );
}
