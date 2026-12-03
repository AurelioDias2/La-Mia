"use client";

import { createContext, useContext } from "react";

export type Nivel = "ADMIN" | "GESTOR" | "PRODUCAO" | "OPERADOR";
const ORDEM: Record<Nivel, number> = { OPERADOR: 1, PRODUCAO: 2, GESTOR: 3, ADMIN: 4 };
const Ctx = createContext<Nivel>("OPERADOR");

export const NivelProvider = ({ nivel, children }: { nivel: Nivel; children: React.ReactNode }) => <Ctx.Provider value={nivel}>{children}</Ctx.Provider>;
/** Só esconde botões: o servidor confere o nível de verdade em toda ação. */
export function useNivel() {
  const nivel = useContext(Ctx);
  return { nivel, gestor: ORDEM[nivel] >= ORDEM.GESTOR, producao: ORDEM[nivel] >= ORDEM.PRODUCAO, admin: nivel === "ADMIN" };
}
