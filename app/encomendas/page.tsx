import { Suspense } from "react";
import { ListaEncomendas } from "@/components/enc/ListaEncomendas";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Suspense fallback={<p className="py-8 text-center text-sm text-gray-500">Carregando…</p>}><ListaEncomendas /></Suspense>;
}
