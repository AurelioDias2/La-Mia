import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { tratarErroDelivery } from "@/lib/delivery-http";
import { trocarMinhaSenha } from "@/lib/senha-propria";

const schema = z.object({ atual: z.string().min(1, "Digite a senha atual."), nova: z.string().min(1, "Digite a senha nova.") });

/** Não passa por `rota()` de propósito: é justamente o que a pessoa com senha temporária precisa conseguir usar. */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "DADOS_INVALIDOS", message: parsed.error.issues[0]?.message ?? "Dados inválidos." }, { status: 400 });
  try {
    await trocarMinhaSenha({ userId: session.user.id, atual: parsed.data.atual, nova: parsed.data.nova });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
