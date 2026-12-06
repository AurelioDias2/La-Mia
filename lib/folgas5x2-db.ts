import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import {
  REGRAS_PADRAO, chaveDoSetor, gerarSemana, lerEquipe, segundaDe, semanaDe, somaDias, textoDaSemana, validarSemana,
  type Folgas, type Pessoa, type Regras, type Setor,
} from "@/lib/folgas5x2";

type Tx = PrismaClient | Prisma.TransactionClient;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const data = (s: string) => new Date(`${s}T00:00:00.000Z`);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const regra = (codigo: string, msg: string) => new RegraDeliveryError(codigo, msg);

// ---------------------------------------------------------------- leitura
export async function lerRegras(tx: Tx): Promise<Regras> {
  const r = await tx.rosterSetting.findUnique({ where: { id: 1 } });
  return r ? { maxSeguidos: r.maxConsecutiveWork, folgasJuntas: r.daysOffTogether, domingosMes: r.sundaysOffPerMonth } : REGRAS_PADRAO;
}

export async function lerSetores(tx: Tx): Promise<Setor[]> {
  const s = await tx.rosterSector.findMany({ orderBy: [{ sortOrder: "asc" }, { label: "asc" }] });
  return s.map((x) => ({ key: x.key, rotulo: x.label, minimo: x.minPresent, fechaDia: x.closedWeekday }));
}

export type PessoaDb = Pessoa & { ativa: boolean; nota: string | null };
export async function lerPessoas(tx: Tx, incluirInativas = false): Promise<PessoaDb[]> {
  const p = await tx.rosterStaff.findMany({ where: incluirInativas ? {} : { active: true }, orderBy: [{ sectorKey: "asc" }, { name: "asc" }] });
  return p.map((x) => ({ id: x.id, nome: x.name, setor: x.sectorKey, coringa: x.wildcard, de: x.activeFrom ? iso(x.activeFrom) : null, ate: x.activeUntil ? iso(x.activeUntil) : null, ativa: x.active, nota: x.note }));
}

export async function folgasEntre(tx: Tx, de: string, ate: string): Promise<{ folgas: Folgas; origem: Map<string, string> }> {
  const rows = await tx.rosterDayOff.findMany({ where: { date: { gte: data(de), lte: data(ate) } } });
  const folgas: Folgas = new Map();
  const origem = new Map<string, string>();
  for (const r of rows) {
    const d = iso(r.date);
    (folgas.get(r.staffId) ?? folgas.set(r.staffId, new Set()).get(r.staffId)!).add(d);
    origem.set(`${r.staffId}|${d}`, r.source);
  }
  return { folgas, origem };
}

/** Primeira data com histórico conhecido (antes dela não se sabe se a pessoa trabalhou). */
async function primeiraFolga(tx: Tx): Promise<string | null> {
  const r = await tx.rosterDayOff.aggregate({ _min: { date: true } });
  return r._min.date ? iso(r._min.date) : null;
}

export async function escalaDaSemana(tx: Tx, qualquerDiaDaSemana: string) {
  if (!ISO.test(qualquerDiaDaSemana)) throw regra("DATA_INVALIDA", "Data inválida.");
  const dias = semanaDe(qualquerDiaDaSemana);
  const [pessoas, setores, regras] = await Promise.all([lerPessoas(tx), lerSetores(tx), lerRegras(tx)]);
  const inicioHist = somaDias(dias[0], -35);
  const { folgas, origem } = await folgasEntre(tx, inicioHist, dias[6]);
  const primeira = (await primeiraFolga(tx)) ?? dias[0];
  const desde = primeira < dias[0] ? primeira : dias[0];
  const feriados = (await tx.holiday.findMany({ where: { active: true, date: { gte: data(dias[0]), lte: data(dias[6]) } } })).map((h) => ({ data: iso(h.date), nome: h.name }));
  const montada = dias.some((d) => pessoas.some((p) => folgas.get(p.id)?.has(d)));
  // Semana ainda sem escala: um aviso só (em vez de uma lista enorme de "faltam folgas")
  const avisos = montada
    ? validarSemana({ dias, pessoas, setores, regras, folgas, desde, feriados })
    : [{ tipo: "SEM_ESCALA", gravidade: "info" as const, texto: "Essa semana ainda não foi montada. Toque em “Montar tudo automático” para o site montar a escala pelas regras." }];
  const ativosNaSemana = pessoas.filter((p) => dias.some((d) => (!p.de || p.de <= d) && (!p.ate || p.ate >= d)));
  return {
    dias, regras, setores, montada,
    pessoas: ativosNaSemana.map((p) => ({ id: p.id, nome: p.nome, setor: p.setor, coringa: p.coringa, nota: p.nota, de: p.de, ate: p.ate, folgas: dias.filter((d) => folgas.get(p.id)?.has(d)).map((d) => ({ data: d, origem: origem.get(`${p.id}|${d}`) ?? "AUTO" })) })),
    avisos,
    texto: textoDaSemana({ dias, pessoas: ativosNaSemana, setores, folgas }),
  };
}

// ---------------------------------------------------------------- montar a escala
/** Monta a escala de `semanas` semanas seguidas a partir da semana que contém `dia`. Ajustes manuais são mantidos. */
export async function gerarEscala(tx: Tx, p: { userId: string; dia: string; semanas?: number; manterAjustes?: boolean; variacao?: number }) {
  if (!ISO.test(p.dia)) throw regra("DATA_INVALIDA", "Data inválida.");
  const total = Math.min(Math.max(p.semanas ?? 1, 1), 8);
  const [pessoas, setores, regras] = await Promise.all([lerPessoas(tx), lerSetores(tx), lerRegras(tx)]);
  if (pessoas.length === 0) throw regra("SEM_EQUIPE", "Cadastre a equipe primeiro (aba Equipe).");
  const semSetor = pessoas.find((x) => !setores.some((s) => s.key === x.setor));
  if (semSetor) throw regra("SETOR_INVALIDO", `O setor de ${semSetor.nome} não existe mais. Corrija na aba Equipe.`);
  const primeira = await primeiraFolga(tx);
  const inicio = segundaDe(p.dia);
  const desde = primeira && primeira < inicio ? primeira : inicio;
  let criadas = 0;

  for (let i = 0; i < total; i++) {
    const dias = semanaDe(somaDias(inicio, 7 * i));
    // apaga o que o site montou nessa semana (e, se pedido, também os ajustes manuais) para refazer
    await tx.rosterDayOff.deleteMany({ where: { date: { gte: data(dias[0]), lte: data(dias[6]) }, ...(p.manterAjustes === false ? {} : { source: "AUTO" }) } });
    const inicioMes = `${dias[6].slice(0, 7)}-01`;
    const de = somaDias(dias[0], -35) < inicioMes ? somaDias(dias[0], -35) : inicioMes;
    const { folgas } = await folgasEntre(tx, de, dias[6]);
    const novas = gerarSemana({ dias, pessoas, setores, regras, folgas, desde, variacao: p.variacao });
    const linhas = [...novas].flatMap(([staffId, ds]) => [...ds].map((d) => ({ staffId, date: data(d), source: "AUTO", createdById: p.userId })));
    if (linhas.length) await tx.rosterDayOff.createMany({ data: linhas, skipDuplicates: true });
    criadas += linhas.length;
  }
  await logAudit(tx, { actorId: p.userId, action: "ROSTER_GENERATED", targetType: "RosterWeek", targetId: inicio, metadata: { semanas: total, folgasCriadas: criadas, manterAjustes: p.manterAjustes !== false } });
  return { semanas: total, folgasCriadas: criadas };
}

/**
 * Volta as regras ao essencial (máx. 6 dias seguidos, 1 domingo de folga por mês, folgas podem ser separadas,
 * nenhum setor fecha em dia fixo, mínimo de presentes = metade do setor). Não mexe em pessoas nem em folgas já marcadas.
 */
export async function restaurarRegrasPadrao(tx: Tx, userId: string) {
  const pessoas = await lerPessoas(tx);
  const setores = await lerSetores(tx);
  await salvarRegras(tx, {
    userId,
    regras: REGRAS_PADRAO,
    setores: setores.map((s) => ({ key: s.key, minimo: Math.ceil(pessoas.filter((x) => x.setor === s.key && !x.coringa).length / 2), fechaDia: null })),
  });
}

/** Ajuste manual: marca ou tira uma folga de uma pessoa num dia. */
export async function marcarFolga(tx: Tx, p: { userId: string; staffId: string; dia: string; folga: boolean }) {
  if (!ISO.test(p.dia)) throw regra("DATA_INVALIDA", "Data inválida.");
  const pessoa = await tx.rosterStaff.findUnique({ where: { id: p.staffId } });
  if (!pessoa) throw regra("NAO_ENCONTRADO", "Pessoa não encontrada.");
  if ((pessoa.activeFrom && iso(pessoa.activeFrom) > p.dia) || (pessoa.activeUntil && iso(pessoa.activeUntil) < p.dia)) throw regra("FORA_DO_PERIODO", `${pessoa.name} não faz parte da equipe nesse dia.`);
  if (p.folga) await tx.rosterDayOff.upsert({ where: { staffId_date: { staffId: p.staffId, date: data(p.dia) } }, create: { staffId: p.staffId, date: data(p.dia), source: "MANUAL", createdById: p.userId }, update: { source: "MANUAL", createdById: p.userId } });
  else await tx.rosterDayOff.deleteMany({ where: { staffId: p.staffId, date: data(p.dia) } });
  await logAudit(tx, { actorId: p.userId, action: p.folga ? "ROSTER_DAYOFF_SET" : "ROSTER_DAYOFF_REMOVED", targetType: "RosterStaff", targetId: p.staffId, metadata: { dia: p.dia } });
}

// ---------------------------------------------------------------- equipe
export async function importarEquipe(tx: Tx, p: { userId: string; texto: string; confirmar: boolean }) {
  const lida = lerEquipe(p.texto);
  if (lida.pessoas.length === 0) throw regra("LISTA_VAZIA", "Não encontrei nenhum funcionário. Use o formato “1. SETOR” e, embaixo, “1. Nome”.");
  const existentes = await tx.rosterStaff.findMany({ select: { name: true, sectorKey: true } });
  const itens = lida.pessoas.map((x) => ({ ...x, jaExiste: existentes.some((e) => e.name === x.nome && e.sectorKey === x.setor) }));
  if (!p.confirmar) return { setores: lida.setores, pessoas: itens, avisos: lida.avisos, cadastradas: 0 };

  const setoresDb = await tx.rosterSector.findMany({ select: { key: true } });
  let ordem = setoresDb.length;
  for (const s of lida.setores) {
    if (setoresDb.some((x) => x.key === s.key)) continue;
    const qtd = lida.pessoas.filter((x) => x.setor === s.key).length;
    await tx.rosterSector.create({ data: { key: s.key, label: s.rotulo, minPresent: Math.max(1, Math.ceil(qtd / 2)), sortOrder: ordem++ } });
  }
  let cadastradas = 0;
  for (const x of itens) {
    if (x.jaExiste) continue;
    await tx.rosterStaff.create({ data: { name: x.nome, sectorKey: x.setor, note: x.nota, wildcard: x.coringa, activeUntil: x.ate ? data(x.ate) : null } });
    cadastradas++;
  }
  await logAudit(tx, { actorId: p.userId, action: "ROSTER_STAFF_IMPORTED", targetType: "RosterStaff", targetId: "lote", metadata: { cadastradas, ignoradas: itens.length - cadastradas } });
  return { setores: lida.setores, pessoas: itens, avisos: lida.avisos, cadastradas };
}

export async function salvarPessoa(tx: Tx, p: { userId: string; id?: string; nome?: string; setor?: string; nota?: string | null; coringa?: boolean; ativa?: boolean; de?: string | null; ate?: string | null }) {
  if (p.setor && !(await tx.rosterSector.findUnique({ where: { key: p.setor } }))) throw regra("SETOR_INVALIDO", "Setor não encontrado.");
  for (const d of [p.de, p.ate]) if (d && !ISO.test(d)) throw regra("DATA_INVALIDA", "Data inválida.");
  const dados = {
    ...(p.nome !== undefined ? { name: p.nome.trim() } : {}),
    ...(p.setor !== undefined ? { sectorKey: p.setor } : {}),
    ...(p.nota !== undefined ? { note: p.nota?.trim() || null } : {}),
    ...(p.coringa !== undefined ? { wildcard: p.coringa } : {}),
    ...(p.ativa !== undefined ? { active: p.ativa } : {}),
    ...(p.de !== undefined ? { activeFrom: p.de ? data(p.de) : null } : {}),
    ...(p.ate !== undefined ? { activeUntil: p.ate ? data(p.ate) : null } : {}),
  };
  if (dados.name !== undefined && dados.name.length < 2) throw regra("NOME_INVALIDO", "Digite o nome.");
  const r = p.id
    ? await tx.rosterStaff.update({ where: { id: p.id }, data: dados })
    : await tx.rosterStaff.create({ data: { name: dados.name ?? "", sectorKey: dados.sectorKey ?? "", ...dados } });
  await logAudit(tx, { actorId: p.userId, action: p.id ? "ROSTER_STAFF_UPDATED" : "ROSTER_STAFF_CREATED", targetType: "RosterStaff", targetId: r.id, metadata: { campos: Object.keys(dados) } });
  return r;
}

export async function salvarRegras(tx: Tx, p: { userId: string; regras?: Partial<Regras>; setores?: { key: string; minimo?: number; fechaDia?: number | null; rotulo?: string }[] }) {
  if (p.regras) {
    const r = p.regras;
    const dados = {
      ...(r.maxSeguidos !== undefined ? { maxConsecutiveWork: r.maxSeguidos } : {}),
      ...(r.folgasJuntas !== undefined ? { daysOffTogether: r.folgasJuntas } : {}),
      ...(r.domingosMes !== undefined ? { sundaysOffPerMonth: r.domingosMes } : {}),
    };
    await tx.rosterSetting.upsert({ where: { id: 1 }, create: { id: 1, ...dados }, update: dados });
  }
  for (const s of p.setores ?? []) {
    const atual = await tx.rosterSector.findUnique({ where: { key: s.key } });
    if (!atual) throw regra("SETOR_INVALIDO", "Setor não encontrado.");
    await tx.rosterSector.update({ where: { key: s.key }, data: { ...(s.minimo !== undefined ? { minPresent: s.minimo } : {}), ...(s.fechaDia !== undefined ? { closedWeekday: s.fechaDia } : {}), ...(s.rotulo ? { label: s.rotulo.trim() } : {}) } });
  }
  await logAudit(tx, { actorId: p.userId, action: "ROSTER_RULES_UPDATED", targetType: "RosterSetting", targetId: "1", metadata: { regras: p.regras ?? null, setores: p.setores?.map((s) => s.key) ?? [] } });
  return { regras: await lerRegras(tx), setores: await lerSetores(tx) };
}

export async function novoSetor(tx: Tx, p: { userId: string; rotulo: string }) {
  const key = chaveDoSetor(p.rotulo);
  if (key.length < 2) throw regra("NOME_INVALIDO", "Digite o nome do setor.");
  if (await tx.rosterSector.findUnique({ where: { key } })) throw regra("SETOR_JA_EXISTE", "Esse setor já existe.");
  const n = await tx.rosterSector.count();
  const s = await tx.rosterSector.create({ data: { key, label: p.rotulo.trim(), sortOrder: n } });
  await logAudit(tx, { actorId: p.userId, action: "ROSTER_SECTOR_CREATED", targetType: "RosterSector", targetId: key });
  return s;
}
