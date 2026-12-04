import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { NivelProvider, type Nivel } from "../components/estoque/NivelContext";

// Teste de fumaça: cada tela do Estoque renderiza (no primeiro quadro, antes de carregar dados) sem quebrar, em cada nível de acesso.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams("aba=entrada"),
  useParams: () => ({ id: "abc" }),
}));

const telas: [string, () => Promise<{ default: () => JSX.Element }>][] = [
  ["Início", () => import("../app/estoque/page")],
  ["Itens", () => import("../app/estoque/itens/page")],
  ["Novo item", () => import("../app/estoque/itens/novo/page")],
  ["Ficha do item", () => import("../app/estoque/itens/[id]/page")],
  ["Movimentar", () => import("../app/estoque/movimentar/page")],
  ["Produção", () => import("../app/estoque/producao/page")],
  ["Compras", () => import("../app/estoque/compras/page")],
  ["Inventário", () => import("../app/estoque/inventario/page")],
  ["Relatórios", () => import("../app/estoque/relatorios/page")],
  ["Ajustes", () => import("../app/estoque/ajustes/page")],
  ["Notas fiscais", () => import("../app/estoque/notas/page")],
  ["Conferência da nota", () => import("../app/estoque/notas/[id]/page")],
  ["Perdas", () => import("../app/estoque/perdas/page")],
  ["Correções", () => import("../app/estoque/correcoes/page")],
  ["Minhas movimentações", () => import("../app/estoque/movimentacoes/page")],
  ["Baixa diária", () => import("../app/estoque/baixa-diaria/page")],
  ["Notificações", () => import("../app/estoque/notificacoes/page")],
  ["Etiquetas", () => import("../app/estoque/etiquetas/page")],
  ["Transferências", () => import("../app/estoque/transferencias/page")],
  ["Cotações", () => import("../app/estoque/cotacoes/page")],
  ["Painel", () => import("../app/estoque/painel/page")],
  ["Extrato do item", () => import("../app/estoque/itens/[id]/extrato/page")],
];

describe("estoque — telas renderizam", () => {
  for (const nivel of ["OPERADOR", "GESTOR", "ADMIN"] as Nivel[]) {
    for (const [nome, carregar] of telas) {
      it(`${nome} (${nivel})`, async () => {
        const Tela = (await carregar()).default;
        const html = renderToString(<NivelProvider nivel={nivel}><Tela /></NivelProvider>);
        expect(html.length).toBeGreaterThan(10);
      });
    }
  }
});
