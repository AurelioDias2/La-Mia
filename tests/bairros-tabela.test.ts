import { describe, expect, it } from "vitest";
import { lerTabelaBairros, planejarImportacao } from "../lib/bairros-tabela";
import { TABELA_INICIAL_BAIRROS } from "../lib/bairros-tabela-inicial";

describe("importador da tabela de taxas", () => {
  it("lê a lista da loja: aceita marcador, travessão e valores com vírgula", () => {
    const r = lerTabelaBairros("* Calhau – R$ 12,00\n- Renascença – R$ 7,50\nPonta d'Areia — R$ 10,00\n\n");
    expect(r.itens).toEqual([
      { name: "Calhau", feeCents: 1200 },
      { name: "Renascença", feeCents: 750 },
      { name: "Ponta d'Areia", feeCents: 1000 },
    ]);
    expect(r.ignoradas).toEqual([]);
  });

  it("mesmo nome com taxas diferentes vira CONFLITO (não escolhe sozinho); repetido igual é ignorado", () => {
    const r = lerTabelaBairros("Raposa – R$ 35,00\nRaposa – R$ 45,00\nRaposa 2 – R$ 45,00\nTuru – R$ 18,00\nTuru – R$ 18,00");
    expect(r.conflitos).toEqual([{ name: "Raposa", taxasCents: [3500, 4500] }]);
    expect(r.itens.map((i) => i.name).sort()).toEqual(["Raposa 2", "Turu"]);
    expect(r.repetidos).toEqual(["Turu"]);
  });

  it("linha que não é 'bairro – valor' (título, lixo) é só avisada", () => {
    const r = lerTabelaBairros("LA MIA DOLCE VITA – TAXAS DE ENTREGA ATUAIS\nCalhau – R$ 12,00\nCentro - R$ abc");
    expect(r.itens).toHaveLength(1);
    expect(r.ignoradas).toHaveLength(2);
  });

  it("a lista real da loja: 33 bairros prontos, sem conflito (Raposa = R$ 35,00; Raposa 2 = R$ 45,00)", () => {
    const r = lerTabelaBairros(TABELA_INICIAL_BAIRROS);
    expect(r.itens).toHaveLength(33);
    expect(r.conflitos).toEqual([]);
    expect(r.itens.find((i) => i.name === "Raposa")!.feeCents).toBe(3500);
    expect(r.itens.find((i) => i.name === "Raposa 2")!.feeCents).toBe(4500);
    expect(r.itens.find((i) => i.name === "Renascença")!.feeCents).toBe(750);
    expect(r.itens.find((i) => i.name === "Ponta do Farol")!.feeCents).toBe(800);
    expect(r.ignoradas).toEqual([]);
  });

  it("compara com o cadastro: novos, iguais, e taxa diferente (não sobrescreve)", () => {
    const plano = planejarImportacao(
      [{ name: "Calhau", feeCents: 1200 }, { name: "Turu", feeCents: 1800 }, { name: "Vinhais", feeCents: 1500 }],
      [{ name: "calhau", aliases: [], internalFeeCents: 1200 }, { name: "Turú", aliases: [], internalFeeCents: 1700 }]
    );
    expect(plano.novos.map((n) => n.name)).toEqual(["Vinhais"]);
    expect(plano.jaExistemIguais.map((n) => n.name)).toEqual(["Calhau"]);
    expect(plano.jaExistemDiferentes).toEqual([{ name: "Turu", feeCents: 1800, taxaAtualCents: 1700 }]);
  });
});
