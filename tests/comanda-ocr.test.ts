import { describe, expect, it } from "vitest";
import { extrairDoTexto } from "@/lib/comanda-ocr";
import { interpretarResposta } from "@/lib/comanda-ia";

// Texto como o OCR gratuito devolve (inclui erros típicos: taxa lida errada "195" no lugar de "7,5")
const SITE = `LA MIA DOLCE VITA

Pedido N.: 97427 — MENUDINO APPSITE
ABERTO EM: 30/11/2026 12:56
IMPRESSO EM: 30/11/2026 12:58
Cliente: Maria Souza

Tel: (98) 99999-1234

Endereco: Rua das Flores, 120
Bairro: Renascenca

Cidade: Sao Luis

1x Cookie Red Velvet 18,00
Subtotal 30,00
+ ENTREGA 195
TOTAL A PAGAR 37,50`;

describe("leitura gratuita da comanda (OCR → campos)", () => {
  it("separa número, cliente, endereço, bairro, data e canal do site próprio; nunca lê a taxa", () => {
    const r = extrairDoTexto(SITE);
    expect(r).toMatchObject({ orderNumber: "97427", customerName: "Maria Souza", address: "Rua das Flores, 120", neighborhood: "Renascenca", dateTime: "30/11/2026 12:56", ifoodFee: null });
    expect(r.channel).toMatch(/MENUDINO/i);
    const l = interpretarResposta(r);
    expect(l.origemSugerida).toBe("SITE_PROPRIO");
    expect(l.naoLidos).toEqual(["ifoodFee"]); // a taxa continua sendo digitada
    expect(l.status).toBe("PARCIAL");
  });

  it("iFood: pedido com #, nome e telefone grudado, bairro no fim do endereço", () => {
    const r = extrairDoTexto("PEDIDO: #3085\nData: 02/12/2026 19:40\nCliente: João Pereira (98) 98888-7777\nEndereço: Av. Principal, 45, Cohama, Sao Luis\niFood");
    expect(r).toMatchObject({ orderNumber: "3085", customerName: "João Pereira", address: "Av. Principal, 45", neighborhood: "Cohama", dateTime: "02/12/2026 19:40" });
    expect(interpretarResposta(r).origemSugerida).toBe("IFOOD");
  });

  it("lixo ou foto ruim: não inventa nada (vira FALHOU e a tela segue manual)", () => {
    const r = extrairDoTexto("~~ ;; ||| 1 2 // ::");
    expect(r).toMatchObject({ orderNumber: null, customerName: null, address: null, neighborhood: null, dateTime: null, photoQuality: "ruim" });
    expect(interpretarResposta(r).status).toBe("FALHOU");
  });

  it("lixo no lugar do nome (ex.: \"ann\") não vira nome; nome na linha de baixo é aceito; rótulo no meio da frase é ignorado", () => {
    expect(extrairDoTexto("Pedido N.: 12345\nCliente: ann\nEndereco: Rua A, 10").customerName).toBeNull();
    expect(extrairDoTexto("Cliente: a1 ;;").customerName).toBeNull();
    expect(extrairDoTexto("Cliente\nMaria Souza\nTel: (98) 99999-1234").customerName).toBe("Maria Souza");
    expect(extrairDoTexto("Cliente\nEndereco\nRua A").customerName).toBeNull();
    expect(extrairDoTexto("1x Bolo sem nome ann\nNome do produto: Bolo").customerName).toBeNull();
  });
});
