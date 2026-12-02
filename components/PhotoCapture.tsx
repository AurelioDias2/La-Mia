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

export function PhotoCapture({
  kind,
  label,
  onChange,
}: {
  kind: "CAIXA_ABERTURA" | "CAIXA_MOVIMENTO" | "CAIXA_FECHAMENTO" | "COMANDA" | "COMANDA_REENVIO" | "RETORNO" | "TAXA_EXTRA" | "RELATORIO_SITE" | "EXTRATO_MAQUININHA" | "PAGAMENTO_MOTOBOY" | "RECLAMACAO";
  label: string;
  /** Recebe o id da foto já guardada no servidor (ou null se removida/falhou). */
  onChange: (evidenceId: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [estado, setEstado] = useState<"vazio" | "enviando" | "ok" | "erro">("vazio");
  const [previa, setPrevia] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function escolher(file: File | undefined) {
    if (!file) return;
    setEstado("enviando");
    setMsg(null);
    onChange(null);
    try {
      const blob = await reduzir(file);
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
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => escolher(e.target.files?.[0])}
      />
      <button type="button" onClick={() => inputRef.current?.click()} disabled={estado === "enviando"} className="btn-secondary w-full">
        {estado === "enviando" ? "Enviando foto…" : estado === "ok" ? "Trocar foto" : "Tirar foto / escolher da galeria"}
      </button>
      {previa && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={previa} alt="Prévia da foto" className="mt-2 max-h-48 rounded-card border border-carvao-100" />
      )}
      {estado === "ok" && <p className="mt-1 text-xs font-semibold text-oliva-500">Foto enviada ✓</p>}
      {estado === "erro" && <p className="mt-1 text-xs text-vinho-500">{msg} Tente de novo.</p>}
    </div>
  );
}
