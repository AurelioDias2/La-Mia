import { Suspense } from "react";
import { Admin } from "@/components/enc/Admin";
import { requireEncomendas } from "@/lib/session";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export default async function Page() {
  const s = await requireEncomendas().catch(() => null);
  if (!s || s.level !== "ADMIN") redirect("/encomendas");
  return <Suspense fallback={null}><Admin /></Suspense>;
}
