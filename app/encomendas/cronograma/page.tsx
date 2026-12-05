import { Suspense } from "react";
import { Cronograma } from "@/components/enc/Cronograma";

export const dynamic = "force-dynamic";
export default function Page() { return <Suspense fallback={null}><Cronograma /></Suspense>; }
