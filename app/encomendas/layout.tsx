import { redirect } from "next/navigation";
import { requireEncomendas } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { Shell } from "@/components/enc/Shell";
import { DialogoHost } from "@/components/DialogoHost";

export const metadata = { title: "La Mia — Encomendas" };

export default async function EncomendasLayout({ children }: { children: React.ReactNode }) {
  // Confere no banco a cada acesso: liberar/tirar o acesso vale na hora. Quem só tem Estoque não entra.
  const { session, level, error, trocarSenha } = await requireEncomendas();
  if (error) redirect("/modulos");
  if (trocarSenha) redirect("/trocar-senha"); // senha temporária: troca antes de usar
  const eu = await prisma.user.findUnique({ where: { id: session!.user.id }, select: { deliveryAccess: true } });
  const temDelivery = level === "ADMIN" || !!eu?.deliveryAccess;
  return (
    <Shell nome={session!.user.name ?? ""} nivel={level!} temDelivery={temDelivery}>
      {children}
      <DialogoHost />
    </Shell>
  );
}
