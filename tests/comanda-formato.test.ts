import { describe, it, expect } from "vitest";
import { interpretarResposta, origemDoCanal } from "@/lib/comanda-ia";
import { interpretarProdutos } from "@/lib/comanda-produtos-ia";
import { mesmoProduto } from "@/lib/delivery-ocorrencias";
import { origemDosCampos } from "@/lib/delivery-pedidos";
import { parseBRL } from "@/lib/money";

describe("comanda do site próprio (Menudino)", () => {
  it("valores cortados no papel viram centavos corretos", () => {
    expect(parseBRL("7,5")).toBe(750);
    expect(parseBRL("18,0")).toBe(1800);
    expect(parseBRL("25,5")).toBe(2550);
  });

  it("lê a comanda real: bairro vindo do endereço, entrega '+ ENTREGA', canal", () => {
    const l = interpretarResposta({
      orderNumber: "97427", customerName: "Cliente", address: "Rua das Flores, S/N", neighborhood: "Renascenca",
      ifoodFee: "7,5", dateTime: "30/11/2026 12:56", channel: "MENUDINO APPSITE", photoQuality: "boa",
    });
    expect(l.status).toBe("LIDO");
    expect(l.campos.ifoodFeeCents).toBe(750);
    expect(l.campos.neighborhood).toBe("Renascenca");
    expect(l.origemSugerida).toBe("SITE_PROPRIO");
  });

  it("produtos com nome quebrado em duas linhas e total de itens", () => {
    const l = interpretarProdutos({
      items: [{ name: "Cookie Red Velvet com Ninho", quantity: 1, unitPrice: "18,00", lineTotal: "18,0" }],
      deliveryFee: "7,5", orderNumber: "97427", customerName: null, channel: "MENUDINO APPSITE",
      hasDiscountOrCombo: false, photoQuality: "boa",
    });
    expect(l.itens[0]).toMatchObject({ nome: "Cookie Red Velvet com Ninho", unitCents: 1800, totalCents: 1800 });
    expect(l.taxaEntregaCents).toBe(750);
    expect(l.origemSugerida).toBe("SITE_PROPRIO");
  });
});

describe("origem pelo canal", () => {
  it("só deduz quando o texto diz", () => {
    expect(origemDoCanal("iFood")).toBe("IFOOD");
    expect(origemDoCanal("MENUDINO APPSITE")).toBe("SITE_PROPRIO");
    expect(origemDoCanal("Entrega Propria")).toBeNull();
    expect(origemDoCanal(null)).toBeNull();
  });
});

describe("comanda do iFood", () => {
  it("a taxa do iFood é sempre MANUAL, mesmo que a IA tenha lido algo", () => {
    const l = interpretarResposta({
      orderNumber: "3085", customerName: "Cliente Teste", address: "Rua das Palmeiras, 21", neighborhood: "Bairro Teste",
      ifoodFee: "9,00", dateTime: "08/11/2026 13:49:55", channel: null, photoQuality: "boa",
    });
    const o = origemDosCampos(l, {
      orderNumber: "3085", customerName: "Cliente Teste", address: "Rua das Palmeiras, 21",
      neighborhood: "Bairro Teste", ifoodFee: 900, dateTime: "08/11/2026 13:49:55",
    }, ["ifoodFee"]);
    expect(o.ifoodFee).toBe("MANUAL");
    expect(o.orderNumber).toBe("IA");
  });
});

describe("mesmoProduto", () => {
  it("casa nome abreviado com o da comanda", () => {
    expect(mesmoProduto("Red Ninho", "Cookie Red Velvet com Ninho")).toBe(true);
    expect(mesmoProduto("Nutella", "Cookie de Nutella")).toBe(true);
  });
  it("não confunde sabores diferentes", () => {
    expect(mesmoProduto("Cookie de Nutella", "Cookie de Café")).toBe(false);
    expect(mesmoProduto("Red Ninho", "Black & White")).toBe(false);
  });
});
