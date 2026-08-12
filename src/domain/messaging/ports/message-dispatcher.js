/**
 * Porta de saída (Driven Port) do bounded context Messaging.
 *
 * Abstrai *qualquer* meio de entrega: SMTP/Gmail hoje, SES/Resend/QStash amanhã.
 * Trocar de provedor é escrever um novo adapter em `infrastructure/email/` —
 * domínio, casos de uso e HTTP permanecem intocados.
 *
 * Contrato:
 *  - `dispatch` resolve com {@link DispatchReceipt} quando o provedor ACEITOU a
 *    mensagem (aceite ≠ entrega na caixa do destinatário);
 *  - lança `DispatchFailedError` (camada de aplicação) em falha permanente;
 *  - deve ser seguro para uso concorrente e reutilizável entre invocações.
 */
export class MessageDispatcher {
  /**
   * @param {import('../entities/outbound-message.js').OutboundMessage} _message
   * @returns {Promise<DispatchReceipt>}
   */
  async dispatch(_message) {
    throw new Error('MessageDispatcher.dispatch: não implementado');
  }

  /**
   * Verificação de saúde do transporte (usada pelo endpoint /api/health).
   *
   * Devolve o **motivo** da falha, não só um booleano: em produção, "SMTP
   * inalcançável" sem código obriga a investigar do zero, enquanto `EAUTH` versus
   * `ETIMEDOUT` aponta direto para credencial versus rede.
   *
   * @returns {Promise<{ reachable: boolean, code: string|null }>}
   */
  async healthCheck() {
    throw new Error('MessageDispatcher.healthCheck: não implementado');
  }
}

/** Comprovante de aceite emitido pelo provedor de entrega. */
export class DispatchReceipt {
  /**
   * @param {object} props
   * @param {string|null} props.providerMessageId
   * @param {string[]} [props.accepted]
   * @param {string[]} [props.rejected]
   * @param {number} [props.latencyMs]
   */
  constructor({ providerMessageId, accepted = [], rejected = [], latencyMs = 0 }) {
    this.providerMessageId = providerMessageId;
    this.accepted = Object.freeze(accepted);
    this.rejected = Object.freeze(rejected);
    this.latencyMs = latencyMs;
    Object.freeze(this);
  }
}
