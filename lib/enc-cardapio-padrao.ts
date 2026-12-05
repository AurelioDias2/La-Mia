// Cardápio oficial de encomendas (conforme o texto enviado pela Administração). Vira dados no banco na primeira vez
// que o módulo é aberto; depois a Administração edita tudo pela tela, sem mexer no código.
// ATENÇÃO: a classificação de cada massa/recheio como Tradicional ou Especial deve ser conferida com o cardápio oficial.

export type CompPadrao = { role: "MASSA" | "RECHEIO"; name: string; category: "TRADICIONAL" | "ESPECIAL" };

export const COMPONENTES_PADRAO: CompPadrao[] = [
  { role: "MASSA", name: "Tradicional", category: "TRADICIONAL" },
  { role: "MASSA", name: "Triplo Chocolate", category: "TRADICIONAL" },
  { role: "MASSA", name: "Red Velvet", category: "TRADICIONAL" },
  { role: "MASSA", name: "Caramelito", category: "TRADICIONAL" },
  { role: "MASSA", name: "Pistache", category: "ESPECIAL" },
  { role: "RECHEIO", name: "Ninho", category: "TRADICIONAL" },
  { role: "RECHEIO", name: "Brigadeiro", category: "TRADICIONAL" },
  { role: "RECHEIO", name: "Doce de Leite", category: "TRADICIONAL" },
  { role: "RECHEIO", name: "Caramelo", category: "TRADICIONAL" },
  { role: "RECHEIO", name: "Nutella", category: "ESPECIAL" },
  { role: "RECHEIO", name: "Geleia de Frutas Vermelhas", category: "ESPECIAL" },
  { role: "RECHEIO", name: "Ninho e Framboesa", category: "ESPECIAL" },
  { role: "RECHEIO", name: "Pink Lemon", category: "ESPECIAL" },
];

// [nome oficial, massa, recheio]
export const COMBOS_PADRAO: [string, string, string][] = [
  ["Red Velvet com Ninho", "Red Velvet", "Ninho"],
  ["Red Velvet com Brigadeiro", "Red Velvet", "Brigadeiro"],
  ["Tradicional com Brigadeiro", "Tradicional", "Brigadeiro"],
  ["Tradicional com Doce de Leite", "Tradicional", "Doce de Leite"],
  ["Tradicional com Ninho", "Tradicional", "Ninho"],
  ["Triplo Chocolate com Ninho", "Triplo Chocolate", "Ninho"],
  ["Triplo Chocolate com Brigadeiro", "Triplo Chocolate", "Brigadeiro"],
  ["Caramelito com Caramelo", "Caramelito", "Caramelo"],
  ["Pistache com Geleia de Frutas Vermelhas", "Pistache", "Geleia de Frutas Vermelhas"],
  ["Tradicional com Nutella", "Tradicional", "Nutella"],
  ["Triplo Chocolate com Nutella", "Triplo Chocolate", "Nutella"],
  ["Tradicional com Ninho e Framboesa", "Tradicional", "Ninho e Framboesa"],
  ["Tradicional com Pink Lemon", "Tradicional", "Pink Lemon"],
];

export const PRECOS_COOKAO_PADRAO = [
  { category: "TRADICIONAL", sizeCm: 20, priceCents: 26000, weightLabel: "2 kg", slicesLabel: "12 a 15 fatias" },
  { category: "TRADICIONAL", sizeCm: 25, priceCents: 30000, weightLabel: "3 kg", slicesLabel: "16 a 20 fatias" },
  { category: "ESPECIAL", sizeCm: 20, priceCents: 30000, weightLabel: "2 kg", slicesLabel: "12 a 15 fatias" },
  { category: "ESPECIAL", sizeCm: 25, priceCents: 33000, weightLabel: "3 kg", slicesLabel: "16 a 20 fatias" },
] as const;

export const MINI_PADRAO = { slug: "mini-cookies-10g", name: "Mini Cookies de 10 g", sabores: [["Tradicional", 180], ["Triplo Chocolate", 180], ["Red Velvet", 180]] as [string, number][] };

export const COOKIE65_PADRAO = {
  slug: "cookies-65g",
  name: "Cookies de 65 g",
  sabores: [
    ["Tradicional", 1000], ["Triplo Chocolate", 1000], ["Cookie NY Style", 1000],
    ["Macadâmia com Chocolate Branco Caramelizado", 1100], ["Nutella", 1100], ["Doce de Leite", 1100], ["Brigadeiro", 1100],
    ["Triplo Chocolate com Ninho", 1100], ["Queijo com Doce de Leite", 1100], ["Red Velvet com Ninho", 1100], ["Caramelito", 1100],
    ["Pistache Puro", 1200], ["Ninho com Framboesa", 1200],
    ["Pink Lemon", 1300], ["Pistache com Framboesa", 1300], ["Kinder White / Black", 1300],
  ] as [string, number][],
};
