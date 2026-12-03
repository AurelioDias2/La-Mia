import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { salvarFotoDoItem } from "@/lib/estoque-foto";
import { erro } from "@/lib/estoque-core";

export const GET = rota("OPERADOR", null, async ({ params, url }) => {
  const f = await prisma.stockPhoto.findUnique({ where: { itemId: params.id } });
  if (!f) return NextResponse.json({ error: "SEM_FOTO" }, { status: 404 });
  return new NextResponse(new Uint8Array(url.searchParams.get("thumb") ? f.thumb : f.data), { headers: { "Content-Type": f.mimeType, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
});
export const POST = rota("OPERADOR", null, async ({ req, params }) => {
  const form = await req.formData().catch(() => null);
  const arq = form?.get("foto");
  if (!(arq instanceof Blob)) throw erro("FOTO_INVALIDA", "Envie a foto.");
  const buf = Buffer.from(await arq.arrayBuffer());
  await transacao((tx) => salvarFotoDoItem(tx, params.id, buf));
});
