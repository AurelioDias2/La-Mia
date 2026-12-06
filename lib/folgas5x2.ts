// Gestão de Folgas 5x2: regras puras (sem banco). Semana de segunda a domingo; cada pessoa trabalha no máximo 5 dias
// e folga os outros 2. O site monta a escala respeitando: mínimo de pessoas por setor/dia, máximo de dias seguidos
// trabalhando, 1+ domingo de folga por mês, rodízio dos dias de uma semana para outra e (opcional) folgas juntas.
// Datas sempre como texto "AAAA-MM-DD" (sem horário, sem fuso).

export type Pessoa = { id: string; nome: string; setor: string; coringa: boolean; de: string | null; ate: string | null };
export type Setor = { key: string; rotulo: string; minimo: number; fechaDia: number | null };
export type Regras = { maxSeguidos: number; folgasJuntas: boolean; domingosMes: number };
/** pessoaId -> datas de folga */
export type Folgas = Map<string, Set<string>>;
export type Aviso = { tipo: string; gravidade: "erro" | "aviso" | "info"; texto: string; pessoaId?: string; setor?: string; data?: string };

export const REGRAS_PADRAO: Regras = { maxSeguidos: 6, folgasJuntas: false, domingosMes: 1 };
export const DIA_CURTO = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const DIA_LONGO = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

// ---------------------------------------------------------------- datas
const ms = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();
export const somaDias = (iso: string, n: number) => new Date(ms(iso) + n * 86400000).toISOString().slice(0, 10);
export const diaSemana = (iso: string) => new Date(ms(iso)).getUTCDay(); // 0 = domingo
export const segundaDe = (iso: string) => somaDias(iso, -((diaSemana(iso) + 6) % 7));
export const semanaDe = (iso: string) => Array.from({ length: 7 }, (_, i) => somaDias(segundaDe(iso), i));
export const brCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
export const brData = (iso: string) => `${brCurta(iso)}/${iso.slice(0, 4)}`;
const mesDe = (iso: string) => iso.slice(0, 7);
const ultimoDomingoDoMes = (iso: string) => {
  const [a, m] = iso.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); // último dia do mês
  return somaDias(ultimo, -diaSemana(ultimo));
};

// ---------------------------------------------------------------- quem trabalha em cada dia
export const ativoNoDia = (p: Pessoa, iso: string) => (!p.de || p.de <= iso) && (!p.ate || p.ate >= iso);
const setorFechado = (s: Setor | undefined, iso: string) => !!s && s.fechaDia !== null && diaSemana(iso) === s.fechaDia;

/** Quantas folgas a pessoa precisa nesta semana: dias de trabalho possíveis − 5 (nunca menos que 0). */
export function folgasNecessarias(p: Pessoa, setor: Setor | undefined, dias: string[]): number {
  const trabalhaveis = dias.filter((d) => ativoNoDia(p, d) && !setorFechado(setor, d)).length;
  return Math.max(0, trabalhaveis - 5);
}

/** Maior sequência de dias trabalhando que encosta nos dias da semana (olhando para trás até `desde`). */
function maiorSequencia(p: Pessoa, setor: Setor | undefined, folgas: Set<string>, dias: string[], desde: string, maxSeguidos: number): number {
  const ini = somaDias(dias[0], -maxSeguidos);
  let atual = 0;
  let maior = 0;
  for (let d = ini; d <= dias[6]; d = somaDias(d, 1)) {
    const trabalha = d >= desde && ativoNoDia(p, d) && !setorFechado(setor, d) && !folgas.has(d);
    atual = trabalha ? atual + 1 : 0;
    if (d >= dias[0]) maior = Math.max(maior, atual);
  }
  return maior;
}

function combinacoes<T>(lista: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (lista.length < k) return [];
  const [a, ...resto] = lista;
  return [...combinacoes(resto, k - 1).map((c) => [a, ...c]), ...combinacoes(resto, k)];
}

const dom = (folgas: Set<string> | undefined, mes: string) => [...(folgas ?? [])].some((d) => mesDe(d) === mes && diaSemana(d) === 0);

// ---------------------------------------------------------------- geração automática de uma semana
export type EntradaGerar = {
  dias: string[]; // 7 datas, segunda a domingo
  pessoas: Pessoa[];
  setores: Setor[];
  regras: Regras;
  /** folgas já existentes (semanas anteriores e as que ficam desta semana, ex: ajustes manuais) */
  folgas: Folgas;
  /** primeira data com histórico conhecido; antes dela não se sabe se a pessoa trabalhou */
  desde: string;
  /** 0 = escala padrão (sempre a mesma); outro número = outra combinação válida (mesmas regras) */
  variacao?: number;
};

/** Número estável (0 a 999) a partir de um texto e da variação: desempata sem quebrar nenhuma regra. */
function sorteio(texto: string, variacao: number): number {
  let h = 2166136261 ^ variacao;
  for (let i = 0; i < texto.length; i++) { h ^= texto.charCodeAt(i); h = Math.imul(h, 16777619); }
  return Math.abs(h) % 1000;
}

/** Devolve só as folgas NOVAS (automáticas) desta semana: pessoaId -> datas. Determinístico. */
export function gerarSemana(e: EntradaGerar): Folgas {
  const { dias, regras } = e;
  const novas: Folgas = new Map();
  const todas = new Map<string, Set<string>>([...e.folgas].map(([k, v]) => [k, new Set(v)]));

  for (const setor of e.setores) {
    const membros = e.pessoas.filter((p) => p.setor === setor.key);
    if (membros.length === 0) continue;
    const capacidade = new Map<string, number>();
    const carga = new Map<string, number>();
    for (const d of dias) {
      const ativos = membros.filter((p) => ativoNoDia(p, d)).length;
      capacidade.set(d, setorFechado(setor, d) ? ativos : Math.max(0, ativos - setor.minimo));
      carga.set(d, membros.filter((p) => ativoNoDia(p, d) && (todas.get(p.id)?.has(d) ?? false)).length);
    }
    const ordem = [...membros].sort((a, b) => {
      const mes = mesDe(dias[6]);
      const sa = dom(todas.get(a.id), mes) ? 1 : 0;
      const sb = dom(todas.get(b.id), mes) ? 1 : 0;
      if (sa !== sb) return sa - sb;
      if (e.variacao) return sorteio(a.id, e.variacao) - sorteio(b.id, e.variacao) || a.id.localeCompare(b.id);
      return a.nome.localeCompare(b.nome, "pt-BR") || a.id.localeCompare(b.id);
    });

    for (const p of ordem) {
      const ja = todas.get(p.id) ?? new Set<string>();
      const jaNaSemana = dias.filter((d) => ja.has(d)).length;
      let precisa = folgasNecessarias(p, setor, dias) - jaNaSemana;
      // fim de contrato no meio da semana: se a sequência ficaria longa demais, ganha uma folga extra
      if (precisa <= 0 && maiorSequencia(p, setor, ja, dias, e.desde, regras.maxSeguidos) > regras.maxSeguidos) precisa = 1;
      if (precisa <= 0) continue;
      const candidatos = dias.filter((d) => ativoNoDia(p, d) && !setorFechado(setor, d) && !ja.has(d));
      let melhor: { custo: number; dias: string[] } | null = null;
      for (const combo of combinacoes(candidatos, Math.min(precisa, candidatos.length))) {
        const simulado = new Set([...ja, ...combo]);
        let custo = 0;
        for (const d of combo) {
          if ((carga.get(d) ?? 0) + 1 > (capacidade.get(d) ?? 0)) custo += 10000; // deixaria o setor abaixo do mínimo
          custo += (carga.get(d) ?? 0) * 50; // espalha as folgas pela semana
          if (e.variacao) custo += sorteio(`${p.id}${d}`, e.variacao) % 15; // só desempata (menor que qualquer regra)
          if (e.folgas.get(p.id)?.has(somaDias(d, -7))) custo += 20; // rodízio: evita repetir o dia da semana passada
          if (diaSemana(d) === 0) custo += dom(ja, mesDe(d)) ? 40 : -30; // domingo de folga: quem ainda não teve no mês tem prioridade
        }
        const seq = maiorSequencia(p, setor, simulado, dias, e.desde, regras.maxSeguidos);
        if (seq > regras.maxSeguidos) custo += 5000 * (seq - regras.maxSeguidos);
        if (regras.folgasJuntas && combo.length === 2 && somaDias(combo[0], 1) !== combo[1]) custo += 200;
        if (!melhor || custo < melhor.custo) melhor = { custo, dias: combo };
      }
      if (!melhor) continue;
      const set = todas.get(p.id) ?? new Set<string>();
      for (const d of melhor.dias) { set.add(d); carga.set(d, (carga.get(d) ?? 0) + 1); }
      todas.set(p.id, set);
      novas.set(p.id, new Set(melhor.dias));
    }
  }
  return novas;
}

// ---------------------------------------------------------------- conferência das regras
export type EntradaValidar = {
  dias: string[];
  pessoas: Pessoa[];
  setores: Setor[];
  regras: Regras;
  folgas: Folgas; // todas as conhecidas (inclui semanas anteriores)
  desde: string;
  feriados?: { data: string; nome: string }[];
};

export function validarSemana(e: EntradaValidar): Aviso[] {
  const avisos: Aviso[] = [];
  const setorDe = new Map(e.setores.map((s) => [s.key, s]));

  for (const p of e.pessoas) {
    const setor = setorDe.get(p.setor);
    if (!e.dias.some((d) => ativoNoDia(p, d))) continue;
    const f = e.folgas.get(p.id) ?? new Set<string>();
    const nasemana = e.dias.filter((d) => f.has(d) && ativoNoDia(p, d)).length;
    const precisa = folgasNecessarias(p, setor, e.dias);
    if (nasemana > precisa) avisos.push({ tipo: "FOLGAS_A_MAIS", gravidade: "aviso", pessoaId: p.id, setor: p.setor, texto: `${p.nome} está com ${nasemana} folgas nesta semana (o normal são ${precisa}).` });
    if (nasemana < precisa) avisos.push({ tipo: "FOLGAS_A_MENOS", gravidade: "erro", pessoaId: p.id, setor: p.setor, texto: `${p.nome} está com só ${nasemana} folga${nasemana === 1 ? "" : "s"} nesta semana (precisa de ${precisa}).` });
    const seq = maiorSequencia(p, setor, f, e.dias, e.desde, e.regras.maxSeguidos + 7);
    if (seq > e.regras.maxSeguidos) avisos.push({ tipo: "DIAS_SEGUIDOS", gravidade: "erro", pessoaId: p.id, setor: p.setor, texto: `${p.nome} trabalharia ${seq} dias seguidos (o máximo é ${e.regras.maxSeguidos}).` });
    if (e.regras.folgasJuntas && nasemana === 2) {
      const [a, b] = e.dias.filter((d) => f.has(d));
      if (somaDias(a, 1) !== b) avisos.push({ tipo: "FOLGAS_SEPARADAS", gravidade: "aviso", pessoaId: p.id, setor: p.setor, texto: `${p.nome} está com as 2 folgas em dias separados (a regra pede folgas seguidas).` });
    }
    // domingo de folga no mês: confere no último domingo do mês
    for (const d of e.dias) {
      if (diaSemana(d) !== 0 || d !== ultimoDomingoDoMes(d) || !ativoNoDia(p, d) || setorFechado(setor, d)) continue;
      const mes = mesDe(d);
      const inicioMes = `${mes}-01`;
      if (e.desde > inicioMes) continue; // sem histórico do mês inteiro, não dá pra afirmar
      const dias = [...f].filter((x) => mesDe(x) === mes && diaSemana(x) === 0).length;
      if (dias < e.regras.domingosMes) avisos.push({ tipo: "DOMINGO_DO_MES", gravidade: "aviso", pessoaId: p.id, setor: p.setor, data: d, texto: `${p.nome} ainda não tem domingo de folga em ${brData(inicioMes).slice(3)} (a regra é ${e.regras.domingosMes} por mês).` });
    }
  }

  for (const s of e.setores) {
    const membros = e.pessoas.filter((p) => p.setor === s.key);
    for (const d of e.dias) {
      if (setorFechado(s, d)) continue;
      const ativos = membros.filter((p) => ativoNoDia(p, d));
      if (ativos.length === 0) continue;
      const presentes = ativos.filter((p) => !(e.folgas.get(p.id)?.has(d))).length;
      if (presentes < s.minimo) {
        const coringas = e.pessoas.filter((p) => p.coringa && p.setor !== s.key && ativoNoDia(p, d) && !(e.folgas.get(p.id)?.has(d)));
        avisos.push({ tipo: "COBERTURA", gravidade: "erro", setor: s.key, data: d, texto: `${s.rotulo} fica com ${presentes} pessoa${presentes === 1 ? "" : "s"} na ${DIA_LONGO[diaSemana(d)]} (${brCurta(d)}); o mínimo é ${s.minimo}.${coringas.length ? ` Coringa disponível: ${coringas.map((c) => c.nome).join(", ")}.` : ""}` });
      }
    }
  }
  for (const f of e.feriados ?? []) {
    if (e.dias.includes(f.data)) avisos.push({ tipo: "FERIADO", gravidade: "info", data: f.data, texto: `Feriado na ${DIA_LONGO[diaSemana(f.data)]} (${brCurta(f.data)}): ${f.nome}. Confira se a loja abre e se a escala cobre o dia.` });
  }
  const peso = { erro: 0, aviso: 1, info: 2 };
  return avisos.sort((a, b) => peso[a.gravidade] - peso[b.gravidade] || (a.data ?? "").localeCompare(b.data ?? ""));
}

// ---------------------------------------------------------------- texto para o WhatsApp
export function textoDaSemana(e: { dias: string[]; pessoas: Pessoa[]; setores: Setor[]; folgas: Folgas }): string {
  const linhas = [`ESCALA DE FOLGAS - semana de ${brCurta(e.dias[0])} a ${brCurta(e.dias[6])}/${e.dias[6].slice(0, 4)}`];
  for (const s of e.setores) {
    const membros = e.pessoas.filter((p) => p.setor === s.key && e.dias.some((d) => ativoNoDia(p, d))).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    if (membros.length === 0) continue;
    linhas.push("", s.rotulo.toUpperCase());
    if (s.fechaDia !== null) linhas.push(`(todo o setor folga na ${DIA_LONGO[s.fechaDia]})`);
    for (const p of membros) {
      const f = e.dias.filter((d) => e.folgas.get(p.id)?.has(d));
      const sufixo = [p.coringa ? "coringa" : null, p.ate && e.dias.includes(p.ate) ? `última semana: até ${brCurta(p.ate)}` : null].filter(Boolean).join(", ");
      linhas.push(`${p.nome}${sufixo ? ` (${sufixo})` : ""}: ${f.length ? `folga ${f.map((d) => `${DIA_LONGO[diaSemana(d)].replace("-feira", "")} (${brCurta(d)})`).join(" e ")}` : "sem folga nesta semana"}`);
    }
  }
  return linhas.join("\n");
}

// ---------------------------------------------------------------- lista de funcionários colada
export type LidaEquipe = {
  setores: { key: string; rotulo: string }[];
  pessoas: { nome: string; setor: string; nota: string | null; coringa: boolean; ate: string | null }[];
  avisos: string[];
};
const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");
export const chaveDoSetor = (rotulo: string) => semAcento(rotulo).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Lê o quadro "1. SETOR / 1. Nome (observação)". Linhas sem número (títulos, totais) são ignoradas. */
export function lerEquipe(texto: string): LidaEquipe {
  const out: LidaEquipe = { setores: [], pessoas: [], avisos: [] };
  let atual: string | null = null;
  for (const bruta of texto.split(/\r?\n/)) {
    const m = bruta.trim().match(/^(\d+)\s*[.)\-]\s*(.+)$/);
    if (!m) continue;
    const conteudo = m[2].trim();
    if (/^total\b/i.test(conteudo)) continue;
    const letras = conteudo.replace(/[^\p{L}]/gu, "");
    if (letras.length >= 3 && conteudo === conteudo.toUpperCase()) {
      const key = chaveDoSetor(conteudo);
      const rotulo = conteudo.charAt(0) + conteudo.slice(1).toLowerCase();
      if (!out.setores.some((s) => s.key === key)) out.setores.push({ key, rotulo });
      atual = key;
      continue;
    }
    if (!atual) continue;
    const par = conteudo.match(/^([^()]+?)\s*(?:\((.*)\))?\s*$/);
    const nome = (par?.[1] ?? conteudo).trim();
    const obs = (par?.[2] ?? "").trim();
    const ate = obs.match(/at[ée]\s+(\d{2})\/(\d{2})\/(\d{4})/i);
    const coringa = /coringa/i.test(obs);
    const resto = obs.replace(/coringa/i, "").replace(/(permanece\s+)?at[ée]\s+\d{2}\/\d{2}\/\d{4}/i, "").replace(/^[\s,;–-]+|[\s,;–-]+$/g, "");
    const nota = resto || null;
    if (!nome) continue;
    if (out.pessoas.some((p) => p.nome === nome && p.setor === atual)) continue;
    out.pessoas.push({ nome, setor: atual, nota, coringa, ate: ate ? `${ate[3]}-${ate[2]}-${ate[1]}` : null });
  }
  const porNome = new Map<string, { nome: string; setores: string[] }>();
  for (const p of out.pessoas) {
    const k = semAcento(p.nome).toLowerCase();
    const g = porNome.get(k) ?? { nome: p.nome, setores: [] };
    g.setores.push(p.setor);
    porNome.set(k, g);
  }
  for (const g of porNome.values()) {
    if (g.setores.length > 1) out.avisos.push(`O nome “${g.nome}” aparece em mais de um setor (${g.setores.map((k) => out.setores.find((x) => x.key === k)?.rotulo ?? k).join(" e ")}). Foi cadastrado como duas pessoas; se for a mesma, avise para unir.`);
  }
  return out;
}
