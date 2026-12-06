/**
 * Módulo Encomendas desligado por enquanto (a loja está criando outro meio de cuidar das encomendas).
 * Os dados e o código ficam guardados; para religar basta definir ENCOMENDAS_ATIVO=true no ambiente (Vercel).
 * Desligado: some do menu de módulos, as telas e a API negam o acesso, e o Delivery não depende mais dele
 * (abrir o caixa não fecha agenda nem pede lista de encomendas).
 */
export const encomendasAtivo = () => process.env.ENCOMENDAS_ATIVO === "true";
