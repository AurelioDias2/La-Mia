import { requireDirector } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";

export { lerCorpo, tratarErroDelivery as tratarErro } from "@/lib/delivery-http";

/** Porteiro da Gestão de Folgas 5x2: só a Administração (conferido no servidor, não só no menu). */
export async function exigirAdm() {
  const { session, error } = await requireDirector();
  if (error || !session) return { resposta: naoAutorizado() } as const;
  return { userId: session.user.id } as const;
}
