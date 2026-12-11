"use client";

// Chamada à API do Estoque: devolve { ok, data, message } sem lançar erro (a tela mostra a mensagem em português).
export async function api<T = any>(caminho: string, opcoes: { method?: string; corpo?: unknown; form?: FormData } = {}): Promise<{ ok: boolean; data: T; message: string | null; status: number }> {
  try {
    const res = await fetch(`/api/estoque/${caminho}`, {
      method: opcoes.method ?? (opcoes.corpo || opcoes.form ? "POST" : "GET"),
      headers: opcoes.corpo ? { "Content-Type": "application/json" } : undefined,
      body: opcoes.form ?? (opcoes.corpo ? JSON.stringify(opcoes.corpo) : undefined),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, data: data as T, message: res.ok ? null : (data?.message ?? (res.status === 401 ? "Sua sessão expirou. Entre de novo." : "Não foi possível concluir. Tente de novo.")), status: res.status };
  } catch {
    // Sem internet: a tela mantém o que foi digitado e a pessoa tenta de novo (a chave do envio impede duplicar).
    return { ok: false, data: null as T, message: "Sem conexão. O que você digitou foi mantido — toque em confirmar de novo quando a internet voltar.", status: 0 };
  }
}

/** Uma chave por envio do formulário: repetir o toque ou reenviar após falha de internet nunca baixa o estoque duas vezes. */
export const novaChave = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const UNIDADES: Record<string, string> = { KG: "kg", G: "g", L: "L", ML: "mL", UN: "un" };
export const TIPOS: Record<string, string> = { INGREDIENTE: "Ingrediente", EMBALAGEM: "Embalagem", MERCADORIA: "Mercadoria", PRODUTO_FABRICADO: "Produto fabricado" };
export const MOTIVOS_SAIDA: [string, string][] = [["USO_LOJA", "Uso na loja (setor)"], ["USO_AVULSO", "Uso avulso"], ["VENDA_MANUAL", "Venda manual"], ["EVENTO", "Evento / encomenda"], ["CORTESIA", "Cortesia / brinde"], ["DOACAO", "Doação"], ["DEGUSTACAO", "Degustação"], ["CONSUMO_INTERNO", "Consumo interno"], ["PERDA", "Perda"], ["AVARIA", "Avaria"], ["VENCIMENTO", "Vencimento"], ["DEVOLUCAO_FORNECEDOR", "Devolução ao fornecedor"]];
export const ROTULO_MOV: Record<string, string> = { ENTRADA: "Entrada", SAIDA: "Saída", TRANSFERENCIA: "Transferência", AJUSTE_INVENTARIO: "Ajuste de inventário", PRODUCAO_CONSUMO: "Consumo na produção", PRODUCAO_ENTRADA: "Produto da produção", ESTORNO: "Estorno" };

/** 19 → "19", 2.5 → "2,5" (sem zeros sobrando). Recebe o texto vindo do servidor. */
export function qtd(v: string | number | null | undefined, un?: string): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  const t = n.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
  return un ? `${t} ${UNIDADES[un] ?? un}` : t;
}
export const reais = (c: number | null | undefined) => (c === null || c === undefined ? "—" : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
export const dataBR = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");
export const horaBR = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
export const hojeISO = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
