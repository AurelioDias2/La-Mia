// Janelinhas DENTRO da página (no lugar de prompt/confirm/alert do navegador, que muitos celulares bloqueiam
// ou fazem sumir sem o usuário perceber). Só no navegador. A tela <DialogoHost /> precisa estar montada.
export type PedidoDialogo =
  | { tipo: "texto"; texto: string; titulo?: string; opcional?: boolean; valorInicial?: string; botao?: string; perigo?: boolean; resolver: (v: string | null) => void }
  | { tipo: "confirmar"; texto: string; titulo?: string; botao?: string; perigo?: boolean; resolver: (v: boolean) => void }
  | { tipo: "aviso"; texto: string; titulo?: string; resolver: () => void };

let ouvinte: ((p: PedidoDialogo) => void) | null = null;
export const registrarHost = (fn: ((p: PedidoDialogo) => void) | null) => { ouvinte = fn; };

/** Pergunta um texto (motivo, observação…). Devolve null se a pessoa cancelar. Com `opcional`, aceita vazio. */
export function pedirTexto(texto: string, opcoes: { titulo?: string; opcional?: boolean; valorInicial?: string; botao?: string; perigo?: boolean } = {}): Promise<string | null> {
  return new Promise((resolver) => {
    if (!ouvinte) { const r = window.prompt(texto, opcoes.valorInicial ?? ""); resolver(r === null ? null : r); return; }
    ouvinte({ tipo: "texto", texto, resolver, ...opcoes });
  });
}

/** Pede confirmação (Sim/Não). */
export function confirmarAcao(texto: string, opcoes: { titulo?: string; botao?: string; perigo?: boolean } = {}): Promise<boolean> {
  return new Promise((resolver) => {
    if (!ouvinte) { resolver(window.confirm(texto)); return; }
    ouvinte({ tipo: "confirmar", texto, resolver, ...opcoes });
  });
}

/** Mostra um aviso com botão OK. */
export function avisar(texto: string, titulo?: string): Promise<void> {
  return new Promise((resolver) => {
    if (!ouvinte) { window.alert(texto); resolver(); return; }
    ouvinte({ tipo: "aviso", texto, titulo, resolver });
  });
}
