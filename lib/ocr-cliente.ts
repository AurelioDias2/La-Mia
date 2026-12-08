/**
 * Leitura gratuita da comanda NO APARELHO (navegador): baixa a foto já enviada, o OCR (tesseract.js, grátis) vira texto
 * e o servidor separa em campos. Se qualquer passo falhar, devolve null e a tela segue 100% manual.
 */
export async function lerComandaGratis(evidenceId: string): Promise<any | null> {
  try {
    const foto = await fetch(`/api/delivery/evidence/${evidenceId}`, { cache: "no-store" });
    if (!foto.ok) return null;
    const blob = await foto.blob();
    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker("por");
    try {
      const { data } = await worker.recognize(blob);
      const texto = (data.text ?? "").trim();
      if (texto.length < 10) return null;
      const res = await fetch("/api/delivery/comandas/ler", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ evidenceId, texto }) });
      return res.ok ? await res.json() : null;
    } finally {
      await worker.terminate().catch(() => {});
    }
  } catch {
    return null;
  }
}
