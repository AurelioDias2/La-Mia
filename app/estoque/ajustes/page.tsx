"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao, pedirTexto } from "@/lib/dialogo";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Previa = { resumo: { total: number; novos: number; existentes: number; duplicados: number; erros: number; comAviso: number }; colunas: string[]; previa: { linha: number; status: string; nome: string; codigo: string | null; unidade: string | null; saldo: string | null; avisos: string[]; erros: string[] }[] };
type Acesso = { id: string; username: string; nome: string | null; status: string; stockAccess: string | null; temDelivery: boolean };
const NIVEIS: [string, string][] = [["OPERADOR", "Operador — registra entradas, saídas, baixa diária e contagens"], ["PRODUCAO", "Produção — também abre e conclui produções"], ["GESTOR", "Gestor — também mínimos, receitas, compras, custos e aprovações"]];

export default function Ajustes() {
  const { admin } = useNivel();
  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-semibold text-vinho-500">Ajustes</h1>
      {admin && <Configuracoes />}
      <Locais />
      <Destinos />
      <Importar />
      {admin && <Acessos />}
      {admin && <Demo />}
      <section className="card space-y-1 text-sm">
        <h2 className="font-display text-lg font-semibold text-vinho-500">Cópia de segurança</h2>
        <p>Os dados ficam no banco de dados do site, que mantém cópias automáticas. Além disso, a qualquer momento você pode baixar tudo em planilha na tela <b>Relatórios</b> (Itens cadastrados, Posição do estoque e Kardex, em CSV ou Excel). Recomendado: baixar a “Posição do estoque” no fim de cada mês e guardar.</p>
      </section>
    </div>
  );
}

function Locais() {
  const [locais, setLocais] = useState<{ id: string; name: string; active: boolean; isDefault: boolean; isSector: boolean; parentId: string | null }[]>([]);
  const [nome, setNome] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const carregar = useCallback(async () => { const r = await api<{ locais: typeof locais }>("locais"); if (r.ok) setLocais(r.data.locais); }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  async function salvar(corpo: object) { const r = await api("locais", { corpo }); if (!r.ok) setMsg(r.message); else { setMsg(null); setNome(""); await carregar(); } }
  async function renomear(l: { id: string; name: string }) {
    const novo = await pedirTexto(`Novo nome para “${l.name}”:`, { titulo: "Renomear local", valorInicial: l.name, botao: "Salvar" });
    if (novo && novo.trim() !== l.name) await salvar({ id: l.id, name: novo.trim() });
  }
  return (
    <section className="card space-y-3">
      <h2 className="font-display text-lg font-semibold text-vinho-500">Locais de estoque</h2>
      <p className="text-xs text-carvao-500">Ex.: Estoque principal, Freezer, Loja. O saldo de cada item é separado por local; transferir não muda o total.</p>
      <p className="text-xs text-carvao-500">Marque como <b>setor</b> os locais que precisam fechar a baixa diária (ex.: Cozinha, Balcão). Um local pode ficar dentro de outro (Estoque central › Prateleira A).</p>
      {locais.map((l) => (
        <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{l.name}{l.isDefault && " (padrão)"}{!l.active && " (inativo)"}</span>
          <span className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={l.isSector} onChange={(e) => void salvar({ id: l.id, name: l.name, isSector: e.target.checked })} />setor</label>
            <select className="field-input w-auto py-1 text-xs" aria-label={`Dentro de (${l.name})`} value={l.parentId ?? ""} onChange={(e) => void salvar({ id: l.id, name: l.name, parentId: e.target.value || null })}><option value="">Nível principal</option>{locais.filter((o) => o.id !== l.id).map((o) => <option key={o.id} value={o.id}>dentro de {o.name}</option>)}</select>
            <button className="text-xs font-semibold text-vinho-500" onClick={() => void renomear(l)}>renomear</button>
            {!l.isDefault && <button className="text-xs font-semibold text-vinho-500" onClick={() => void salvar({ id: l.id, name: l.name, active: !l.active })}>{l.active ? "desativar" : "ativar"}</button>}
            {!l.isDefault && <BotaoExcluir tipo="EXCLUIR_LOCAL" id={l.id} nome={l.name} aoConcluir={() => void carregar()} />}
          </span>
        </div>
      ))}
      <div className="flex gap-2"><input className="field-input flex-1" placeholder="Novo local" value={nome} onChange={(e) => setNome(e.target.value)} /><button className="btn-primary" disabled={nome.trim().length < 2} onClick={() => void salvar({ name: nome })}>Criar</button></div>
      {msg && <p className="text-sm text-red-700">{msg}</p>}
    </section>
  );
}

function Importar() {
  const [tipo, setTipo] = useState<"produtos" | "fornecedores">("produtos");
  const arq = useRef<HTMLInputElement>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(modo: "previa" | "confirmar") {
    const f = arq.current?.files?.[0];
    if (!f) { setErro("Escolha a planilha primeiro."); return; }
    setOcupado(true); setErro(null); setResultado(null);
    const form = new FormData(); form.append("arquivo", f); form.append("tipo", tipo); form.append("modo", modo);
    const r = await api<any>("importar", { form });
    setOcupado(false);
    if (!r.ok) { setErro(r.message); return; }
    if (tipo === "fornecedores") { setResultado(`Fornecedores: ${r.data.criados} novo(s), ${r.data.existentes} já existiam, ${r.data.problemas.length} linha(s) com problema.`); return; }
    if (modo === "previa") { setPrevia(r.data); return; }
    setPrevia(null);
    const d = r.data;
    setResultado(`${d.jaImportadoAntes ? "Esse arquivo já tinha sido importado antes (nada foi duplicado). " : ""}Itens novos: ${d.criados}. Já existiam: ${d.jaExistiam}. Saldos iniciais lançados: ${d.saldosCriados}. Linhas com problema (ignoradas): ${d.linhasComProblema.length}.`);
  }
  async function confirmar() {
    if (!previa) return;
    if (!(await confirmarAcao(`Importar ${previa.resumo.novos + previa.resumo.existentes} linha(s) válida(s)? ${previa.resumo.erros + previa.resumo.duplicados} linha(s) com erro/duplicadas serão ignoradas. Importar duas vezes o mesmo arquivo não duplica nada.`, { botao: "Importar" }))) return;
    await enviar("confirmar");
  }
  return (
    <section className="card space-y-3">
      <h2 className="font-display text-lg font-semibold text-vinho-500">Importar planilha (MarketUP)</h2>
      <p className="text-xs text-carvao-500">Primeiro você vê a <b>prévia</b> (nada é gravado): o sistema aponta duplicados, células vazias, unidade incompatível e saldo negativo, linha por linha. Só depois confirma.</p>
      <div className="flex gap-2 text-sm">
        {(["produtos", "fornecedores"] as const).map((t) => <button key={t} onClick={() => { setTipo(t); setPrevia(null); setResultado(null); }} className={`rounded-full border px-4 py-1.5 font-semibold ${tipo === t ? "border-vinho-500 bg-vinho-500 text-white" : "border-carvao-100 bg-white"}`}>{t === "produtos" ? "Produtos e saldos" : "Fornecedores"}</button>)}
      </div>
      <p className="text-xs"><a className="font-semibold text-vinho-500 underline" href={`/estoque/modelo-${tipo}.csv`} download>Baixar planilha-modelo ({tipo})</a> · No MarketUP: Catálogo → Produtos → Exportar (produtos); Relatórios → Estoque → Kardex → Excel (movimentos).</p>
      <input ref={arq} type="file" accept=".csv,.xlsx" className="block w-full text-sm" onChange={() => { setPrevia(null); setResultado(null); }} />
      <div className="flex gap-2"><button className="btn-secondary" disabled={ocupado} onClick={() => void enviar("previa")}>{ocupado ? "Lendo…" : tipo === "produtos" ? "Ver prévia" : "Importar fornecedores"}</button></div>
      {erro && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{erro}</p>}
      {resultado && <p className="rounded-lg bg-green-50 p-2 text-sm font-semibold text-green-800">{resultado}</p>}
      {previa && (
        <div className="space-y-2">
          <p className="text-sm"><b>{previa.resumo.total}</b> linhas · <b className="text-green-700">{previa.resumo.novos} novas</b> · {previa.resumo.existentes} já existem · <b className="text-amber-700">{previa.resumo.duplicados} repetidas</b> · <b className="text-red-700">{previa.resumo.erros} com erro</b> · {previa.resumo.comAviso} com aviso</p>
          <div className="max-h-72 overflow-auto rounded-xl border border-carvao-100"><table className="w-full min-w-max text-left text-xs"><thead className="sticky top-0 bg-crosta-50"><tr><th className="px-2 py-1">Linha</th><th className="px-2">Situação</th><th className="px-2">Nome</th><th className="px-2">Código</th><th className="px-2">Saldo</th><th className="px-2">Problemas</th></tr></thead>
            <tbody>{previa.previa.map((l) => <tr key={l.linha} className="border-t border-carvao-100/60 align-top"><td className="px-2 py-1">{l.linha}</td><td className={`px-2 font-semibold ${l.status === "ERRO" ? "text-red-700" : l.status === "NOVO" ? "text-green-700" : "text-amber-700"}`}>{l.status === "NOVO" ? "Novo" : l.status === "EXISTE" ? "Já existe" : l.status === "ERRO" ? "Erro" : "Repetido"}</td><td className="px-2">{l.nome}</td><td className="px-2 font-mono">{l.codigo ?? ""}</td><td className="px-2">{l.saldo ?? ""}</td><td className="px-2 text-red-700">{[...l.erros, ...l.avisos].join(" ")}</td></tr>)}</tbody></table></div>
          <button className="btn-primary" disabled={ocupado || previa.resumo.novos + previa.resumo.existentes === 0} onClick={() => void confirmar()}>Confirmar importação das linhas válidas</button>
        </div>
      )}
    </section>
  );
}

function Acessos() {
  const [lista, setLista] = useState<Acesso[]>([]);
  const [nome, setNome] = useState("");
  const [nivel, setNivel] = useState("OPERADOR");
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [novo, setNovo] = useState<{ username: string; senha: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const carregar = useCallback(async () => { const r = await api<{ acessos: Acesso[] }>("acessos"); if (r.ok) setLista(r.data.acessos); }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  async function criar() {
    const r = await api<{ username: string; senha: string }>("acessos", { corpo: { nome: nome || null, level: nivel, usuario: usuario.trim() || null, senha: senha || null } });
    if (!r.ok) { setMsg(r.message); return; }
    setMsg(null); setNome(""); setUsuario(""); setSenha(""); setNovo({ username: r.data.username, senha: r.data.senha }); await carregar();
  }
  async function mudar(corpo: object) {
    const r = await api<{ username: string; senha?: string }>("acessos", { method: "PATCH", corpo });
    if (!r.ok) { void avisar(r.message ?? ""); return; }
    if (r.data.senha) setNovo({ username: r.data.username, senha: r.data.senha });
    await carregar();
  }
  async function alternarLogin(a: Acesso) {
    const desativar = a.status === "ATIVO";
    if (!(await confirmarAcao(desativar ? `Desativar o login de ${a.nome ?? a.username}? A pessoa não consegue mais entrar. O histórico do que ela lançou continua. Dá para reativar depois.` : `Reativar o login de ${a.nome ?? a.username}?`, { botao: desativar ? "Desativar login" : "Reativar", perigo: desativar }))) return;
    await mudar({ userId: a.id, status: desativar ? "INATIVO" : "ATIVO" });
  }
  return (
    <section className="card space-y-3">
      <h2 className="font-display text-lg font-semibold text-vinho-500">Quem acessa o Estoque</h2>
      <p className="text-xs text-carvao-500">Cada pessoa tem o seu login (o histórico mostra quem fez cada movimento). A Administração (você) tem acesso a tudo.</p>
      {novo && <div className="rounded-xl border border-green-300 bg-green-50 p-3 text-sm"><p className="font-semibold text-green-800">Anote agora — a senha não aparece de novo:</p><p>Usuário: <b className="font-mono">{novo.username}</b></p><p>Senha: <b className="font-mono">{novo.senha}</b></p><button className="mt-1 text-xs font-semibold underline" onClick={() => setNovo(null)}>Já anotei</button></div>}
      {lista.map((a) => (
        <div key={a.id} className="space-y-1 rounded-xl border border-carvao-100 p-3 text-sm">
          <p className="font-semibold">{a.nome ?? a.username} <span className="font-mono text-xs font-normal text-carvao-500">{a.username}</span>{a.status !== "ATIVO" && <span className="ml-2 text-xs text-red-700">inativo</span>}{a.temDelivery && <span className="ml-2 text-xs text-carvao-500">(também Delivery)</span>}</p>
          <div className="flex flex-wrap items-center gap-2">
            <select className="field-input w-auto py-1.5 text-sm" value={a.stockAccess ?? ""} onChange={(e) => void mudar({ userId: a.id, stockAccess: e.target.value || null })}><option value="">Sem acesso ao Estoque</option>{NIVEIS.map(([v, t]) => <option key={v} value={v}>{t.split(" — ")[0]}</option>)}</select>
            {a.stockAccess && <button className="text-xs font-semibold text-vinho-500" onClick={() => void mudar({ userId: a.id, novaSenha: true })}>nova senha</button>}
            {!a.temDelivery && <button className="text-xs font-semibold text-red-700" onClick={() => void alternarLogin(a)}>{a.status === "ATIVO" ? "desativar login" : "reativar login"}</button>}
          </div>
        </div>
      ))}
      <div className="space-y-2 rounded-xl bg-crosta-50 p-3">
        <p className="field-label">Criar um login novo para o Estoque</p>
        <input className="field-input" placeholder="Nome da pessoa (opcional)" value={nome} onChange={(e) => setNome(e.target.value)} />
        <input className="field-input" placeholder="Usuário para entrar (opcional — se vazio o sistema cria)" autoCapitalize="none" value={usuario} onChange={(e) => setUsuario(e.target.value)} />
        <input className="field-input" placeholder="Senha temporária (opcional — se vazio o sistema gera)" value={senha} onChange={(e) => setSenha(e.target.value)} />
        <p className="text-xs text-carvao-500">A senha é temporária: no primeiro acesso a pessoa é obrigada a trocar por uma só dela.</p>
        <select className="field-input" value={nivel} onChange={(e) => setNivel(e.target.value)}>{NIVEIS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        {msg && <p className="text-sm text-red-700">{msg}</p>}
        <button className="btn-primary" onClick={() => void criar()}>Criar login</button>
      </div>
    </section>
  );
}

function Demo() {
  const [msg, setMsg] = useState<string | null>(null);
  async function carregar() { const r = await api<{ itens: number }>("demo", { method: "POST" }); setMsg(r.ok ? "Dados de exemplo carregados (itens, fornecedores e uma receita fictícios). Vá em Itens e Produção para treinar." : r.message); }
  async function remover() {
    if (!(await confirmarAcao("Remover todos os dados de EXEMPLO (itens, saldos, produções e fornecedores fictícios)? Seus dados reais não são afetados.", { perigo: true, botao: "Remover exemplos" }))) return;
    const r = await api("demo", { method: "DELETE" }); setMsg(r.ok ? "Dados de exemplo removidos." : r.message);
  }
  return (
    <section className="card space-y-2">
      <h2 className="font-display text-lg font-semibold text-vinho-500">Ambiente de treino (dados fictícios)</h2>
      <p className="text-xs text-carvao-500">Carrega itens, saldos, fornecedores e uma receita de mentira para a equipe treinar sem medo. Tudo marcado como “exemplo” e removível de uma vez.</p>
      <div className="flex gap-2"><button className="btn-secondary text-sm" onClick={() => void carregar()}>Carregar dados de exemplo</button><button className="btn-secondary text-sm text-red-700" onClick={() => void remover()}>Remover dados de exemplo</button></div>
      {msg && <p className="text-sm font-semibold">{msg}</p>}
    </section>
  );
}

function Configuracoes() {
  const [c, setC] = useState<{ diasAlertaValidade: string; fechamentoHora: string; fechamentoDias: number[]; limitePerda: string; aumentoPrecoPct: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    void api<{ diasAlertaValidade: number[]; fechamentoHora: string; fechamentoDias: number[]; limitePerdaCents: number; aumentoPrecoPct: number }>("config").then((r) => r.ok && setC({ diasAlertaValidade: r.data.diasAlertaValidade.join(", "), fechamentoHora: r.data.fechamentoHora, fechamentoDias: r.data.fechamentoDias, limitePerda: (r.data.limitePerdaCents / 100).toFixed(2).replace(".", ","), aumentoPrecoPct: String(r.data.aumentoPrecoPct) }));
  }, []);
  if (!c) return null;
  const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  async function salvar() {
    setMsg(null); setErro(null);
    const dias = c!.diasAlertaValidade.split(/[\s,;]+/).filter(Boolean).map(Number);
    const r = await api("config", { method: "PUT", corpo: { diasAlertaValidade: dias, fechamentoHora: c!.fechamentoHora, fechamentoDias: c!.fechamentoDias, limitePerdaCents: c!.limitePerda, aumentoPrecoPct: Number(c!.aumentoPrecoPct.replace(",", ".")) } });
    if (!r.ok) setErro(r.message); else setMsg("Configurações salvas.");
  }
  return (
    <section className="card space-y-3">
      <h2 className="font-display text-lg font-semibold text-vinho-500">Regras do Estoque</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="field-label">Avisar validade com quantos dias (separe por vírgula)</span><input className="field-input" value={c.diasAlertaValidade} onChange={(e) => setC({ ...c, diasAlertaValidade: e.target.value })} /></label>
        <label className="block"><span className="field-label">Horário-limite da baixa diária</span><input type="time" className="field-input" value={c.fechamentoHora} onChange={(e) => setC({ ...c, fechamentoHora: e.target.value })} /></label>
        <label className="block"><span className="field-label">Perda acima de (R$) espera aprovação</span><input className="field-input" inputMode="decimal" value={c.limitePerda} onChange={(e) => setC({ ...c, limitePerda: e.target.value })} /></label>
        <label className="block"><span className="field-label">Avisar quando o preço subir mais de (%)</span><input className="field-input" inputMode="decimal" value={c.aumentoPrecoPct} onChange={(e) => setC({ ...c, aumentoPrecoPct: e.target.value })} /></label>
      </div>
      <div><span className="field-label">Dias em que a baixa diária é exigida</span>
        <div className="mt-1 flex flex-wrap gap-2">{DIAS.map((d, i) => <label key={d} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={c.fechamentoDias.includes(i)} onChange={(e) => setC({ ...c, fechamentoDias: e.target.checked ? [...c.fechamentoDias, i] : c.fechamentoDias.filter((x) => x !== i) })} />{d}</label>)}</div></div>
      {erro && <p className="text-sm text-red-700">{erro}</p>}{msg && <p className="text-sm font-semibold text-green-800">{msg}</p>}
      <button className="btn-primary" onClick={() => void salvar()}>Salvar regras</button>
    </section>
  );
}

function Destinos() {
  const { gestor } = useNivel();
  const [lista, setLista] = useState<{ id: string; name: string; active: boolean }[]>([]);
  const [nome, setNome] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const carregar = useCallback(async () => { const r = await api<{ destinos: typeof lista }>("destinos"); if (r.ok) setLista(r.data.destinos); }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  async function salvar(corpo: object) { const r = await api("destinos", { corpo }); if (!r.ok) setMsg(r.message); else { setMsg(null); setNome(""); await carregar(); } }
  async function renomear(d: { id: string; name: string }) {
    const novo = await pedirTexto(`Novo nome para “${d.name}”? (as saídas antigas continuam com o nome que tinham quando foram feitas)`, { titulo: "Renomear destino", valorInicial: d.name, botao: "Salvar" });
    if (novo && novo.trim() !== d.name) await salvar({ id: d.id, name: novo.trim() });
  }
  return (
    <section className="card space-y-3">
      <h2 className="font-display text-lg font-semibold text-vinho-500">Destinos de saída</h2>
      <p className="text-xs text-carvao-500">Para onde o produto vai quando sai do estoque: Frente da loja, Cozinha, Eventos… Aparece na tela de Saída e fica salvo em cada lançamento (dá para ver depois no extrato e no relatório “Saídas por destino”).</p>
      {lista.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{d.name}{!d.active && " (inativo)"}</span>
          {gestor && <span className="flex items-center gap-3"><button className="text-xs font-semibold text-vinho-500" onClick={() => void renomear(d)}>renomear</button><button className="text-xs font-semibold text-vinho-500" onClick={() => void salvar({ id: d.id, name: d.name, active: !d.active })}>{d.active ? "desativar" : "ativar"}</button></span>}
        </div>
      ))}
      {gestor && <div className="flex gap-2"><input className="field-input flex-1" placeholder="Novo destino" value={nome} onChange={(e) => setNome(e.target.value)} /><button className="btn-primary" disabled={nome.trim().length < 2} onClick={() => void salvar({ name: nome })}>Adicionar</button></div>}
      {msg && <p className="text-sm text-red-700">{msg}</p>}
    </section>
  );
}
