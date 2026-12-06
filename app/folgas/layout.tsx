import Link from "next/link";
import { redirect } from "next/navigation";
import { requireDirector } from "@/lib/session";
import { SignOutButton } from "@/components/SignOutButton";
import { DialogoHost } from "@/components/DialogoHost";

export const metadata = { title: "La Mia — Gestão de Folgas 5x2" };
export const dynamic = "force-dynamic";

// Módulo só da Administração: conferido no servidor a cada acesso (funcionário que digitar o endereço volta pra escolha de módulos).
export default async function FolgasLayout({ children }: { children: React.ReactNode }) {
  const { session, error } = await requireDirector();
  if (error || !session) redirect("/modulos");
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#20232B]" style={{ fontFamily: "var(--font-inter), system-ui, sans-serif" }}>
      <header className="sticky top-0 z-20 border-b border-[#E5E7EB] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#651D35] text-base font-bold text-white">L</span>
            <div className="leading-tight"><p className="text-sm font-semibold">Gestão de Folgas 5x2</p><p className="text-xs text-gray-500">Administração</p></div>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/modulos" className="inline-flex min-h-[44px] items-center rounded-lg px-3 text-sm font-medium hover:bg-[#F7F8FA]">Outros módulos</Link>
            <div className="w-24"><SignOutButton /></div>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-24 pt-4 md:px-6">{children}</main>
      <DialogoHost />
    </div>
  );
}
