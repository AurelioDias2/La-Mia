"use client";

import { useRef, useState } from "react";

// Reduz a foto no celular antes de enviar (a câmera gera 3-8MB; ~300KB basta
// pra ler uma comanda e cabe no limite de envio).
async function reduzir(file: File, maxLado = 1600, qualidade = 0.8): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const escala = Math.min(1, maxLado / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, erro) =>
    canvas.toBlob((b) => (b ? ok(b) : erro(new Error("Não foi possível ler a foto."))), "image/jpeg", qualidade)
  );
}

// Prints de conversa, comprovantes de Pix e o print da maquininha que o motoboy manda pelo WhatsApp já estão no celular (galeria): nesses casos além da câmera
// tem o botão de anexar da galeria. Nas demais (comanda, caixa…) a foto é tirada na hora.
const ACEITA_GALERIA = ["RECLAMACAO", "PAGAMENTO_MOTOBOY", "EXTRATO_MAQUININHA"];

export function PhotoCapture({
  kind,
  label,
  onChange,
  permitirGaleria = false,
}: {
  kind: "CAIXA_ABERTURA" | "CAIXA_MOVIMENTO" | "CAIXA_FECHAMENTO" | "COMANDA" | "COMANDA_REENVIO" | "RETORNO" | "TAXA_EXTRA" | "RELATORIO_SITE" | "EXTRATO_MAQUININHA" | "PAGAMENTO_MOTOBOY" | "RECLAMACAO";
  label: string;
  /** Recebe o id da foto já guardada no servidor (ou null se removida/falhou). */
  onChange: (evidenceId: string | null) => void;
  /** Só a Administração: foto que chegou por WhatsApp (ex: extrato da maquininha de quem já foi pra casa) pode vir da galeria. */
  permitirGaleria?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const galeriaRef = useRef<HTMLInputElement>(null);
  const galeria = permitirGaleria || ACEITA_GALERIA.includes(kind);
  const ehPrint = ACEITA_GALERIA.includes(kind);
  const [estado, setEstado] = useState<"vazio" | "enviando" | "ok" | "erro">("vazio");
  const [previa, setPrevia] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function escolher(file: File | undefined) {
    if (!file) return;
    // Anti-fraude: onde a regra é "foto tirada na hora", recusa arquivo antigo (de galeria/outro dia).
    if (!galeria && file.lastModified > 946684800000 && Date.now() - file.lastModified > 10 * 60 * 1000) {
      setEstado("erro");
      setMsg("Essa foto não foi tirada agora (é um arquivo antigo da galeria). Tire uma foto nova com a câmera.");
      onChange(null);
      return;
    }
    setEstado("enviando");
    setMsg(null);
    onChange(null);
    try {
      const blob = galeria ? await reduzir(file, 2400, 0.85) : await reduzir(file); // print de conversa pode ser comprido: mantém mais definição
      setPrevia(URL.createObjectURL(blob));
      const form = new FormData();
      form.append("kind", kind);
      form.append("file", blob, "foto.jpg");
      const res = await fetch("/api/delivery/evidence", { method: "POST", body: form });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message ?? "Não foi possível enviar a foto.");
      setEstado("ok");
      onChange(data.id);
    } catch (e) {
      // Só diz "enviada" quando o servidor confirmou que guardou.
      setEstado("erro");
      setMsg(e instanceof Error ? e.message : "Não foi possível enviar a foto.");
    }
  }

  return (
    <div>
      <p className="field-label">{label}</p>
      <input ref={inputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { escolher(e.target.files?.[0]); e.target.value = ""; }} />
      {galeria && <input ref={galeriaRef} type="file" accept="image/*" className="hidden" onChange={(e) => { escolher(e.target.files?.[0]); e.target.value = ""; }} />}
      {galeria ? (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => galeriaRef.current?.click()} disabled={estado === "enviando"} className="btn-primary">
            {estado === "enviando" ? "Enviando…" : estado === "ok" ? (ehPrint ? "Trocar print" : "Trocar foto") : ehPrint ? "Anexar print da galeria" : "Anexar da galeria"}
          </button>
          <button type="button" onClick={() => inputRef.current?.click()} disabled={estado === "enviando"} className="btn-secondary">Tirar foto</button>
        </div>
      ) : (
        <button type="button" onClick={() => inputRef.current?.click()} disabled={estado === "enviando"} className="btn-secondary w-full">
          {estado === "enviando" ? "Enviando foto…" : estado === "ok" ? "Trocar foto" : "Tirar foto"}
        </button>
      )}
      {previa && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={previa} alt="Prévia da foto" className="mt-2 max-h-48 rounded-card border border-carvao-100" />
      )}
      {estado === "ok" && <p className="mt-1 text-xs font-semibold text-oliva-500">Foto enviada ✓</p>}
      {estado === "erro" && <p className="mt-1 text-xs text-vinho-500">{msg} Tente de novo.</p>}
    </div>
  );
}
