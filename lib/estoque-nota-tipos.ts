export type LoteDaNota = { code: string; expiresAt: string; quantity: string; manufacturedAt?: string | null };
export type LinhaLida = {
  description: string; supplierCode?: string | null; ean?: string | null; quantity: string; unit?: string | null; unitPriceCents?: number | null; totalCents?: number | null;
  lots?: LoteDaNota[]; lowConfidence?: string[];
};
export type NotaLida = {
  supplierName?: string | null; supplierCnpj?: string | null; number?: string | null; series?: string | null; accessKey?: string | null; issuedAt?: string | null;
  totalCents?: number | null; freightCents?: number | null; discountCents?: number | null; lowConfidence?: string[]; linhas: LinhaLida[];
};
