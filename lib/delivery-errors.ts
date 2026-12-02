export class RegraDeliveryError extends Error {
  constructor(public codigo: string, mensagem: string) {
    super(mensagem);
  }
}
