"use client";

// Envio das comandas para a impressora térmica pelo navegador. Prioridade: QZ Tray (impressão direta, sem janela, com corte).
// Plano B: impressão pelo navegador (abre a janela de impressão do Windows).
import { comRodape, documentoHtml, paraBase64, paraEscPos, type Charset, type Linha } from "@/lib/enc-impressao";

export type ConfigImpressora = { printerName: string | null; connection: "USB" | "ETHERNET"; paperWidthMm: number; autoCut: boolean; autoPrintOnCreate: boolean; podeConfigurar?: boolean };
export type ComandaParaImprimir = { id: string; number: number; linhas: Linha[]; hash: string };
export type ResultadoImpressao = { id: string; number: number; ok: boolean; erro?: string };
export type ModoImpressao = "QZ" | "NAVEGADOR";

const CHAVE_CHARSET = "enc:imp:charset";
const CHAVE_MODO = "enc:imp:modo";
export const lerCharset = (): Charset => { try { const v = localStorage.getItem(CHAVE_CHARSET); return v === "cp850" || v === "ascii" ? v : "cp860"; } catch { return "cp860"; } };
export const gravarCharset = (c: Charset) => { try { localStorage.setItem(CHAVE_CHARSET, c); } catch { /* ignora */ } };
export const lerModo = (): ModoImpressao => { try { return localStorage.getItem(CHAVE_MODO) === "NAVEGADOR" ? "NAVEGADOR" : "QZ"; } catch { return "QZ"; } };
export const gravarModo = (m: ModoImpressao) => { try { localStorage.setItem(CHAVE_MODO, m); } catch { /* ignora */ } };

let qzCache: any = null;
async function qz(): Promise<any> {
  if (qzCache) return qzCache;
  const mod: any = await import("qz-tray");
  qzCache = mod.default ?? mod;
  return qzCache;
}

/** Conecta ao QZ Tray do computador (o QZ pergunta uma vez se pode liberar este site: clique em "Allow"). */
export async function conectarQz(): Promise<any> {
  const q = await qz();
  if (q.websocket.isActive()) return q;
  try { await q.websocket.connect({ retries: 2, delay: 1 }); } catch (e: any) {
    throw new Error("Não consegui falar com o QZ Tray. Confira se ele está aberto neste computador (ícone na barra do Windows) e clique em “Allow” se ele perguntar.");
  }
  return q;
}

export async function listarImpressoras(): Promise<string[]> {
  const q = await conectarQz();
  const r = await q.printers.find();
  return (Array.isArray(r) ? r : [r]).filter(Boolean).map(String).sort((a: string, b: string) => a.localeCompare(b));
}

async function enviarQz(config: ConfigImpressora, linhas: Linha[], charset: Charset) {
  const q = await conectarQz();
  const nome = config.printerName || (await q.printers.getDefault());
  if (!nome) throw new Error("Nenhuma impressora escolhida. Peça à Administração para escolher a impressora em Configurações → Impressora.");
  const bytes = paraEscPos(comRodape(linhas, new Date()), { corte: config.autoCut, charset });
  await q.print(q.configs.create(nome), [{ type: "raw", format: "command", flavor: "base64", data: paraBase64(bytes) }]);
}

async function registrar(itens: { orderId: string; hash: string; status: "ENVIADA" | "FALHA"; error?: string | null; mode: ModoImpressao }[], batchId: string | null) {
  try {
    await fetch("/api/encomendas/impressao/registro", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itens, batchId }) });
  } catch { /* o papel já saiu; o registro pode ser refeito pela tela de impressão */ }
}

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Imprime uma por vez, na ordem recebida, registrando cada resultado na hora (assim um lote interrompido não repete o que já saiu). */
export async function imprimirComandas(p: { comandas: ComandaParaImprimir[]; config: ConfigImpressora; modo?: ModoImpressao; charset?: Charset; aoProgredir?: (r: ResultadoImpressao, feitas: number, total: number) => void }): Promise<ResultadoImpressao[]> {
  const modo = p.modo ?? lerModo();
  const charset = p.charset ?? lerCharset();
  const lote = p.comandas.length > 1 ? `lote-${Date.now().toString(36)}` : null;
  const out: ResultadoImpressao[] = [];

  if (modo === "NAVEGADOR") {
    imprimirNavegador(p.comandas.map((c) => comRodape(c.linhas, new Date())));
    const ok = window.confirm(`As ${p.comandas.length === 1 ? "comanda saiu" : p.comandas.length + " comandas saíram"} na impressora?\n\nOK = sim, marcar como impressa(s).\nCancelar = não saiu (continua como não impressa).`);
    for (const c of p.comandas) {
      const r: ResultadoImpressao = ok ? { id: c.id, number: c.number, ok: true } : { id: c.id, number: c.number, ok: false, erro: "Impressão não confirmada pelo atendente." };
      out.push(r);
      await registrar([{ orderId: c.id, hash: c.hash, status: ok ? "ENVIADA" : "FALHA", error: r.erro ?? null, mode: "NAVEGADOR" }], lote);
      p.aoProgredir?.(r, out.length, p.comandas.length);
    }
    return out;
  }

  await conectarQz(); // se o QZ não estiver aberto, avisa antes de tentar qualquer comanda
  for (const c of p.comandas) {
    let r: ResultadoImpressao;
    try {
      await enviarQz(p.config, c.linhas, charset);
      r = { id: c.id, number: c.number, ok: true };
    } catch (e: any) {
      r = { id: c.id, number: c.number, ok: false, erro: String(e?.message ?? e).slice(0, 300) };
    }
    out.push(r);
    await registrar([{ orderId: c.id, hash: c.hash, status: r.ok ? "ENVIADA" : "FALHA", error: r.erro ?? null, mode: "QZ" }], lote);
    p.aoProgredir?.(r, out.length, p.comandas.length);
    if (r.ok && out.length < p.comandas.length) await pausa(400); // dá tempo da guilhotina trabalhar
  }
  return out;
}

/** Impressão de teste (não grava nada na encomenda). */
export async function imprimirTeste(config: ConfigImpressora, linhas: Linha[]) {
  if (lerModo() === "NAVEGADOR") { imprimirNavegador([linhas]); return; }
  await enviarQz(config, linhas, lerCharset());
}

function imprimirNavegador(comandas: Linha[][]) {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(f);
  const d = f.contentDocument!;
  d.open(); d.write(documentoHtml(comandas)); d.close();
  setTimeout(() => { try { f.contentWindow!.focus(); f.contentWindow!.print(); } finally { setTimeout(() => f.remove(), 60000); } }, 300);
}
