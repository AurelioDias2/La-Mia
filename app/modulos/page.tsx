import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SignOutButton } from "@/components/SignOutButton";

// Depois do login: escolher o módulo. Quem só tem um, entra direto nele.
export default async function ModulosPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/");

  const admin = session.user.role === "DIRETOR_ADMIN";
  const folgasHref = admin ? "/admin" : "/funcionario";

  let temDelivery = admin;
  if (!admin) {
    const u = await prisma.user.findUnique({ where: { id: session.user.id }, select: { deliveryAccess: true, status: true } });
    temDelivery = !!u && u.status === "ATIVO" && !!u.deliveryAccess;
  }
  if (!temDelivery) redirect(folgasHref);
  // Login só do Delivery (sem ficha de funcionário) não tem a área de folgas: vai direto.
  if (!admin && !session.user.employeeId) redirect("/delivery");

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-crosta-50 px-6 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <p className="mb-1 font-display text-sm italic text-crosta-500">Olá, {session.user.name}</p>
          <h1 className="font-display text-3xl font-semibold leading-tight text-vinho-500">Onde você quer entrar?</h1>
        </div>

        <div className="space-y-3">
          <Link href="/delivery" className="card block transition hover:border-vinho-500">
            <p className="font-display text-xl font-semibold text-vinho-500">Delivery</p>
            <p className="text-sm text-carvao-500">Expediente, motoboys, caixa, entregas e pagamentos.</p>
          </Link>
          <Link href={folgasHref} className="card block transition hover:border-vinho-500">
            <p className="font-display text-xl font-semibold text-vinho-500">Gestão de Folgas</p>
            <p className="text-sm text-carvao-500">Folgas, escalas, créditos e funcionários.</p>
          </Link>
        </div>

        <div className="mt-6">
          <SignOutButton />
        </div>
      </div>
    </main>
  );
}
