/**
 * DTO de saída do caso de uso SendMessage.
 *
 * É a fronteira do contrato público: a apresentação serializa isso e nada mais.
 * Nunca contém o corpo da mensagem nem qualquer dado de credencial.
 */
export class SendMessageResult {
  /**
   * @param {object} props
   * @param {string} props.messageId
   * @param {string} props.status
   * @param {string|null} props.providerMessageId
   * @param {number} props.recipientCount
   * @param {string[]} props.accepted
   * @param {string[]} props.rejected
   * @param {number} props.latencyMs
   * @param {boolean} [props.replayed]
   */
  constructor({
    messageId,
    status,
    providerMessageId,
    recipientCount,
    accepted,
    rejected,
    latencyMs,
    replayed = false,
  }) {
    this.messageId = messageId;
    this.status = status;
    this.providerMessageId = providerMessageId;
    this.recipientCount = recipientCount;
    this.accepted = Object.freeze(accepted);
    this.rejected = Object.freeze(rejected);
    this.latencyMs = latencyMs;
    this.replayed = replayed;
    Object.freeze(this);
  }

  /** Cópia marcada como replay — usada quando a resposta vem do cache de idempotência. */
  asReplay() {
    return new SendMessageResult({ ...this, replayed: true });
  }
}
