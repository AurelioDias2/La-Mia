import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { hashPassword } from "../lib/password";
import { dataDoExpediente } from "../lib/delivery-date";
import { carregarCatalogo, configDeRegras } from "../lib/enc-catalogo-db";
import { cancelarEncomenda, criarEncomenda, editarEncomenda } from "../lib/enc-pedidos";
import { registrarPagamentoManual } from "../lib/enc-pagamentos";
import { pendenciasEncomendas } from "../lib/enc-agenda";
import { desfazerFechamentoDoExpediente, envioPendente, fecharAgendaDoDia, limparTelefone, proximoDiaDeRetirada, registrarEnvioDoDia, salvarDestinatario, statusDoDia } from "../lib/enc-dia";
import { criarAcessoEncomendas } from "../lib/enc-acessos";
import { textoEncomendasDoDia } from "../lib/enc-mensagens";
import { HORARIOS_PADRAO } from "../lib/enc-regras";
import { dataDeIso, isoDe, somarDias } from "../lib/enc-tempo";
import type { EntradaItem } from "../lib/enc-preco";

async function usuario(nome: string) {
  return prisma.user.create({ data: { username: `${nome}-${Math.random().toString(36).slice(2, 7)}`, passwordHash: await hashPassword("x12345"), role: "FUNCIONARIO", status: "ATIVO", ordersAccess: "OPERACIONAL" } });
}
async function cookao(): Promise<EntradaItem> {
  const cat = await carregarCatalogo(prisma);
  return { kind: "COOKAO", sizeCm: 20, massaId: cat.componentes.find((c) => c.role === "MASSA" && c.name === "Tradicional")!.id, recheioId: cat.componentes.find((c) => c.role === "RECHEIO" && c.name === "Brigadeiro")!.id, fruits: true };
}
/** primeira data de segunda a sábado depois de hoje + `min` dias */
function dataUtil(min: number) {
  let d = somarDias(dataDoExpediente(), min);
  while (d.getUTCDay() === 0) d = somarDias(d, 1);
  return isoDe(d);
}

describe("lista das encomendas do dia seguinte", () => {
  beforeEach(resetDb);

  it("o próximo dia de retirada pula o domingo", () => {
    const cfg = { horarios: HORARIOS_PADRAO } as Parameters<typeof proximoDiaDeRetirada>[0];
    const sabado = dataDeIso("2026-12-12"), sexta = dataDeIso("2026-12-11");
    expect(isoDe(proximoDiaDeRetirada(cfg, sexta))).toBe("2026-12-12");
    expect(isoDe(proximoDiaDeRetirada(cfg, sabado))).toBe("2026-12-14");
  });

  it("telefone do destinatário: aceita com ou sem 55 e recusa lixo", () => {
    expect(limparTelefone("(98) 98888-0002")).toBe("98988880002");
    expect(limparTelefone("+55 98 98888-0001")).toBe("98988880001");
    expect(limparTelefone("123")).toBeNull();
  });

  it("encomenda exige o nome de quem pegou; fica registrado e aparece na lista", async () => {
    const ana = await usuario("ana");
    const base = { userId: ana.id, attendantId: ana.id, itens: [await cookao()], customerName: "Maria", phone: "5598991234567", dataIso: dataUtil(5), minutos: 900 };
    await expect(criarEncomenda(prisma, { ...base, attendantName: "" })).rejects.toThrow(/nome do atendente/i);
    await expect(criarEncomenda(prisma, { ...base, attendantName: " A " })).rejects.toThrow(/nome do atendente/i);
    const { id } = await criarEncomenda(prisma, { ...base, attendantName: "  Leandra " });
    expect((await prisma.customOrder.findUniqueOrThrow({ where: { id } })).attendantName).toBe("Leandra");
  });

  it("abrir o caixa fecha a agenda do dia seguinte; a lista sai com nome, itens, pago e quanto falta cobrar", async () => {
    const admin = await criarDiretor();
    const ana = await usuario("ana");
    const hoje = dataDoExpediente();
    const amanha = proximoDiaDeRetirada(await configDeRegras(prisma), hoje);
    const iso = isoDe(amanha);
    // 1 encomenda paga a entrada, 1 sem pagamento, 1 cancelada (não entra), 1 de outro dia (não entra)
    const itens = [await cookao()];
    const a = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Leandra", itens, customerName: "Maria Paga", phone: "5598991111111", dataIso: iso, minutos: 900, ehAdmin: true });
    const b = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Thiago", itens, customerName: "João Sem Pagar", phone: "5598992222222", dataIso: iso, minutos: 840, ehAdmin: true });
    const c = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Leandra", itens, customerName: "Cancelada", phone: "5598993333333", dataIso: iso, minutos: 780, ehAdmin: true });
    await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Leandra", itens, customerName: "Outro Dia", phone: "5598994444444", dataIso: dataUtil(9), minutos: 900 });
    await registrarPagamentoManual(prisma, { orderId: a.id, userId: admin.id, nivel: "ADMIN", amountCents: 15000, method: "DINHEIRO" } as any);
    await cancelarEncomenda(prisma, { id: c.id, userId: admin.id, nivel: "ADMIN", motivo: "cliente desistiu" });
    await prisma.orderDayRecipient.createMany({ data: [{ name: "Amanda", phone: "98988880001", sortOrder: 0 }, { name: "Aurelio", phone: "98988880002", sortOrder: 1 }] });

    const r = await fecharAgendaDoDia(prisma, { businessDate: hoje, userId: ana.id, atendente: "Leandra" });
    expect(r.dataIso).toBe(iso);
    const st = await statusDoDia(prisma, iso);
    expect(st.fechada).toBe(true);
    expect(st.quantidade).toBe(2);
    expect(st.texto).toContain(`ENCOMENDAS DO DIA ${iso.split("-").reverse().join("/")}`);
    expect(st.texto).toContain("Caixa aberto por: Leandra");
    expect(st.texto).toContain("Maria Paga");
    expect(st.texto).toContain("João Sem Pagar");
    expect(st.texto).not.toContain("Cancelada");
    expect(st.texto).not.toContain("Outro Dia");
    expect(st.texto).toContain("Cookão tradicional 20 cm — massa Tradicional, recheio Brigadeiro, COM frutas");
    expect(st.texto).toContain("FALTA COBRAR");
    expect(st.texto).toContain("ENTRADA CONFIRMADA — liberada para a produção");
    expect(st.texto).toContain("NÃO ENVIAR À PRODUÇÃO — falta a entrada");
    expect(st.texto).toContain("Atendente: Thiago");
    expect(st.texto.indexOf("1) 14h")).toBeGreaterThan(-1);
    expect(st.texto.indexOf("2) 15h")).toBeGreaterThan(-1); // ordenado por horário
    expect(st.destinatarios.map((d) => d.nome)).toEqual(["Amanda", "Aurelio"]);
    expect(st.destinatarios[0].whatsapp).toContain("https://wa.me/5598988880001?text=");
    expect(st.pendente).toBe(true);
    void b;

    // repetir não muda o fechamento
    await fecharAgendaDoDia(prisma, { businessDate: hoje, userId: ana.id, atendente: "Outra" });
    expect(await prisma.orderAgendaClosure.count()).toBe(1);
    expect((await statusDoDia(prisma, iso)).fechadaPor).toBe("Leandra");
  });

  it("agenda fechada: atendente não registra nem muda encomenda naquele dia; a Administração pode", async () => {
    const ana = await usuario("ana");
    const hoje = dataDoExpediente();
    const iso = isoDe(proximoDiaDeRetirada(await configDeRegras(prisma), hoje));
    const itens = [await cookao()];
    const antes = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Ana", itens, customerName: "Maria", phone: "5598991111111", dataIso: iso, minutos: 900, ehAdmin: true });
    await fecharAgendaDoDia(prisma, { businessDate: hoje, userId: ana.id, atendente: "Ana" });
    await expect(criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Ana", itens, customerName: "Nova", phone: "5598995555555", dataIso: iso, minutos: 900 })).rejects.toThrow(/agenda de .* já foi fechada/);
    const v = await prisma.customOrder.findUniqueOrThrow({ where: { id: antes.id } });
    await expect(editarEncomenda(prisma, { userId: ana.id, id: antes.id, versaoEsperada: v.version, notes: "mudou" })).rejects.toThrow(/já foi fechada/);
    const adm = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Adm", itens, customerName: "Pela Adm", phone: "5598996666666", dataIso: iso, minutos: 900, ehAdmin: true });
    expect(adm.id).toBeTruthy();
    await editarEncomenda(prisma, { userId: ana.id, id: antes.id, versaoEsperada: v.version, notes: "mudou", ehAdmin: true });
    // outro dia continua livre
    const outro = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Ana", itens, customerName: "Outro", phone: "5598997777777", dataIso: dataUtil(9), minutos: 900 });
    expect(outro.id).toBeTruthy();
  });

  it("enviar: cada destinatário é registrado; a pendência some quando todos receberam; apagar o dia de teste desfaz o fechamento", async () => {
    const ana = await usuario("ana");
    const hoje = dataDoExpediente();
    await prisma.orderDayRecipient.createMany({ data: [{ name: "Amanda", phone: "98988880001", sortOrder: 0 }, { name: "Aurelio", phone: "98988880002", sortOrder: 1 }] });
    const [amanda, aurelio] = await prisma.orderDayRecipient.findMany({ orderBy: { sortOrder: "asc" } });
    await expect(registrarEnvioDoDia(prisma, { dataIso: "2030-01-01", recipientId: amanda.id, userId: ana.id })).rejects.toThrow(/ainda não foi fechada/);
    const { dataIso } = await fecharAgendaDoDia(prisma, { businessDate: hoje, userId: ana.id, atendente: "Leandra", shiftId: "turno-1" });
    expect(await envioPendente(prisma, hoje)).toBe(dataIso);
    expect((await pendenciasEncomendas(prisma, hoje)).some((p) => p.tipo === "ENVIAR_LISTA_DO_DIA" && p.prioridade === "ALTA" && p.titulo.includes("Amanda e Aurelio"))).toBe(true);

    await registrarEnvioDoDia(prisma, { dataIso, recipientId: amanda.id, userId: ana.id });
    expect((await registrarEnvioDoDia(prisma, { dataIso, recipientId: amanda.id, userId: ana.id })).jaRegistrado).toBe(true);
    let st = await statusDoDia(prisma, dataIso);
    expect(st.destinatarios.find((d) => d.nome === "Amanda")!.enviadoPor).toBe("Leandra");
    expect(st.pendente).toBe(true);
    expect((await pendenciasEncomendas(prisma, hoje)).find((p) => p.tipo === "ENVIAR_LISTA_DO_DIA")?.titulo).toContain("Aurelio");

    await registrarEnvioDoDia(prisma, { dataIso, recipientId: aurelio.id, userId: ana.id });
    st = await statusDoDia(prisma, dataIso);
    expect(st.pendente).toBe(false);
    expect(await envioPendente(prisma, hoje)).toBeNull();
    expect((await pendenciasEncomendas(prisma, hoje)).some((p) => p.tipo === "ENVIAR_LISTA_DO_DIA")).toBe(false);
    expect((await prisma.orderAgendaSend.findFirstOrThrow()).text).toContain("ENCOMENDAS DO DIA");

    await desfazerFechamentoDoExpediente(prisma, "turno-1");
    expect(await prisma.orderAgendaClosure.count()).toBe(0);
  });

  it("destinatário: cadastra, valida telefone e pode parar de receber", async () => {
    const admin = await criarDiretor();
    await expect(salvarDestinatario(prisma, { adminId: admin.id, nome: "X", telefone: "98988880001" })).rejects.toThrow(/nome/i);
    await expect(salvarDestinatario(prisma, { adminId: admin.id, nome: "Amanda", telefone: "12" })).rejects.toThrow(/telefone/i);
    const r = await salvarDestinatario(prisma, { adminId: admin.id, nome: "Amanda", telefone: "(98) 98888-0001" });
    expect(r.phone).toBe("98988880001");
    await salvarDestinatario(prisma, { adminId: admin.id, id: r.id, nome: "Amanda", telefone: "98988880001", ativo: false });
    expect((await prisma.orderDayRecipient.findUniqueOrThrow({ where: { id: r.id } })).active).toBe(false);
    expect(await envioPendente(prisma, dataDoExpediente())).toBeNull();
  });

  it("texto técnico: dia sem encomendas avisa que a agenda está fechada", () => {
    const t = textoEncomendasDoDia(dataDeIso("2026-12-14"), [], { atendente: "Leandra" });
    expect(t).toContain("ENCOMENDAS DO DIA 14/12/2026 (segunda-feira)");
    expect(t).toContain("Nenhuma encomenda registrada");
  });
});

describe("login novo das Encomendas", () => {
  beforeEach(resetDb);
  it("cria com senha temporária (obrigada a trocar), não repete usuário e valida os dados", async () => {
    const admin = await criarDiretor();
    const r = await criarAcessoEncomendas(prisma, { adminId: admin.id, usuario: "maria.teste", senha: "temp1234", nivel: "RESPONSAVEL" });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: r.id } });
    expect(u).toMatchObject({ role: "FUNCIONARIO", status: "ATIVO", ordersAccess: "RESPONSAVEL", mustChangePassword: true });
    expect(u.passwordHash).not.toContain("temp1234");
    await expect(criarAcessoEncomendas(prisma, { adminId: admin.id, usuario: "MARIA.TESTE", senha: "temp1234", nivel: "OPERACIONAL" })).rejects.toThrow(/já existe/);
    await expect(criarAcessoEncomendas(prisma, { adminId: admin.id, usuario: "a b", senha: "temp1234", nivel: "OPERACIONAL" })).rejects.toThrow(/usuário deve ter/);
    await expect(criarAcessoEncomendas(prisma, { adminId: admin.id, usuario: "outra", senha: "123", nivel: "OPERACIONAL" })).rejects.toThrow(/pelo menos 6/);
  });
});
