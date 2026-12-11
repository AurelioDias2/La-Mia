import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma";
import { resetDb } from "./db";
import { criarItem } from "../lib/estoque-itens";
import { registrarEntrada, registrarSaida } from "../lib/estoque-core";
import { gerarRelatorio } from "../lib/estoque-relatorios";
import { extratoDoItem } from "../lib/estoque-extrato";
import { D } from "../lib/estoque-unidades";
import { criarDiretor } from "./helpers";

const T = <R,>(f: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<R>) => prisma.$transaction(f);

describe("estoque — destino da saída (uso na loja)", () => {
  beforeEach(async () => { await resetDb(); await prisma.stockDestination.create({ data: { name: "Frente da loja" } }); await prisma.stockDestination.create({ data: { name: "Antigo", active: false } }); });

  it("grava o destino na saída, exige destino em 'Uso na loja' e recusa destino inexistente ou desativado", async () => {
    const adm = await criarDiretor();
    const item = await criarItem(prisma, { userId: adm.id, name: "Leite", type: "INGREDIENTE", unit: "L" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: item.id, quantity: D(10) }] }));
    await expect(T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_LOJA", linhas: [{ itemId: item.id, quantity: D(1) }] }))).rejects.toMatchObject({ codigo: "DESTINO_OBRIGATORIO" });
    await expect(T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_LOJA", destination: "Lugar nenhum", linhas: [{ itemId: item.id, quantity: D(1) }] }))).rejects.toMatchObject({ codigo: "DESTINO_INVALIDO" });
    await expect(T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_LOJA", destination: "Antigo", linhas: [{ itemId: item.id, quantity: D(1) }] }))).rejects.toMatchObject({ codigo: "DESTINO_INVALIDO" });
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_LOJA", destination: "Frente da loja", linhas: [{ itemId: item.id, quantity: D(3) }] }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "CORTESIA", linhas: [{ itemId: item.id, quantity: D(1) }] })); // destino opcional nos outros motivos
    const mov = await prisma.stockMovement.findMany({ where: { itemId: item.id, kind: "SAIDA" }, orderBy: { createdAt: "asc" } });
    expect(mov.map((m) => [m.reason, m.destination])).toEqual([["USO_LOJA", "Frente da loja"], ["CORTESIA", null]]);
    const ext = await extratoDoItem(prisma, { itemId: item.id }, false);
    expect(ext.linhas.find((l) => l.motivo === "Uso na loja")?.destino).toBe("Frente da loja");
  });

  it("relatório 'Saídas por destino' soma por destino e item", async () => {
    const adm = await criarDiretor();
    const item = await criarItem(prisma, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: item.id, quantity: D(20) }] }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_LOJA", destination: "Frente da loja", linhas: [{ itemId: item.id, quantity: D(2) }] }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_LOJA", destination: "Frente da loja", linhas: [{ itemId: item.id, quantity: D(3) }] }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: item.id, quantity: D(1) }] }));
    const doc = await gerarRelatorio(prisma, "destinos", {}, false);
    const txt = JSON.stringify(doc.secoes);
    expect(txt).toContain("Frente da loja");
    expect(txt).toContain("(não informado)");
    expect(txt).toMatch(/5 kg|5,0* kg|"5"/);
  });
});
