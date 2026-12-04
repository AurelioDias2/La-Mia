import { redirect } from "next/navigation";
import { requireEstoque } from "@/lib/estoque-permissoes";
import { DialogoHost } from "@/components/DialogoHost";
import { NivelProvider } from "@/components/estoque/NivelContext";
import { Shell } from "@/components/estoque/Shell";

export default async function EstoqueLayout({ children }: { children: React.ReactNode }) {
  // Confere no banco a cada acesso: liberar/tirar o acesso vale na hora.
  const { session, nivel, error } = await requireEstoque();
  if (error || !session || !nivel) redirect("/modulos");
  return (
    <NivelProvider nivel={nivel}>
      <Shell nome={session.user.name ?? "Usuário"} nivel={nivel}>{children}</Shell>
      <DialogoHost />
    </NivelProvider>
  );
}
