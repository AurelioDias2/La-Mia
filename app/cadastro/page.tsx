import { redirect } from "next/navigation";

// Cadastro público desativado: só a Administração cria acessos. (A tela antiga está no histórico do git.)
export default function CadastroPage() {
  redirect("/");
}
