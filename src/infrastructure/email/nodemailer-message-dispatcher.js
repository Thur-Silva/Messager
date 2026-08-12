import { MessageDispatcher, DispatchReceipt } from '../../domain/messaging/ports/message-dispatcher.js';
import { DispatchFailedError } from '../../application/errors.js';

/**
 * Códigos de erro de transporte que indicam falha **temporária** — vale retentar.
 * Qualquer outro é tratado como permanente (autenticação, endereço recusado).
 */
const TRANSIENT_CODES = new Set([
  'ETIMEDOUT',
  'ECONNECTION',
  'ECONNRESET',
  'ESOCKET',
  'EDNS',
  'EAGAIN',
  'ECONNREFUSED',
  'EPIPE',
]);

/**
 * Adapter SMTP da porta `MessageDispatcher`.
 *
 * Este é o **único** arquivo do projeto que sabe o que é nodemailer. É também a
 * fronteira onde erros de infraestrutura são traduzidos para a linguagem da
 * aplicação (`DispatchFailedError`, com `transient` já classificado) — nenhum
 * detalhe de SMTP escapa para cima.
 */
export class NodemailerMessageDispatcher extends MessageDispatcher {
  /**
   * @param {object} deps
   * @param {import('nodemailer').Transporter} deps.transporter
   * @param {import('../../domain/messaging/ports/clock.js').Clock} deps.clock
   */
  constructor({ transporter, clock }) {
    super();
    this.transporter = transporter;
    this.clock = clock;
  }

  /**
   * @param {import('../../domain/messaging/entities/outbound-message.js').OutboundMessage} message
   * @returns {Promise<DispatchReceipt>}
   */
  async dispatch(message) {
    const startedAt = this.clock.monotonicMs();

    try {
      const info = await this.transporter.sendMail(this.#toMailOptions(message));
      const latencyMs = Math.round(this.clock.monotonicMs() - startedAt);

      const accepted = (info.accepted ?? []).map(String);
      const rejected = (info.rejected ?? []).map(String);

      // Zero aceitos = o e-mail não vai chegar a ninguém. Isso é falha, mesmo
      // que o SMTP não tenha lançado exceção.
      if (accepted.length === 0) {
        throw new DispatchFailedError(
          `nenhum destinatário aceito pelo servidor (recusados: ${rejected.join(', ') || 'n/d'})`,
          { transient: false, providerCode: info.response ?? null },
        );
      }

      return new DispatchReceipt({
        providerMessageId: info.messageId ?? null,
        accepted,
        rejected,
        latencyMs,
      });
    } catch (error) {
      if (error instanceof DispatchFailedError) throw error;
      throw NodemailerMessageDispatcher.#translate(error);
    }
  }

  /** Traduz o agregado para o formato do transporte. */
  #toMailOptions(message) {
    const from = message.senderName
      ? { name: message.senderName, address: message.sender.value }
      : message.sender.value;

    return {
      from,
      to: message.recipients.to.map(String),
      cc: message.recipients.cc.length > 0 ? message.recipients.cc.map(String) : undefined,
      bcc: message.recipients.bcc.length > 0 ? message.recipients.bcc.map(String) : undefined,
      replyTo: message.replyTo ? message.replyTo.value : undefined,
      subject: message.subject.value,
      html: message.body.html ?? undefined,
      text: message.body.text ?? undefined,
      // Correlaciona o log da API com o cabeçalho da mensagem entregue: dado um
      // e-mail recebido, achamos a requisição que o originou.
      headers: { 'X-Ivy-Message-Id': message.id.value },
    };
  }

  /**
   * Classifica o erro de transporte. Códigos 4xx do SMTP são temporários por
   * definição (RFC 5321 §4.2.1); 5xx são permanentes.
   */
  static #translate(error) {
    const code = error?.code ?? null;
    const responseCode = Number(error?.responseCode ?? 0);

    const transient =
      TRANSIENT_CODES.has(code) || (responseCode >= 400 && responseCode < 500) || code === 'ETLS';

    const reason =
      code === 'EAUTH'
        ? 'credenciais SMTP recusadas — confira SMTP_USER e a senha de app em SMTP_PASS'
        : (error?.message ?? 'erro desconhecido no transporte');

    return new DispatchFailedError(reason, { transient, providerCode: code ?? String(responseCode || '') });
  }

  /**
   * Handshake SMTP sem enviar mensagem — usado pelo health check profundo.
   *
   * Propaga o código do erro (`EAUTH`, `ETIMEDOUT`, …), nunca a mensagem crua do
   * provedor: o código é diagnóstico suficiente e não carrega dado sensível.
   */
  async healthCheck() {
    try {
      await this.transporter.verify();
      return { reachable: true, code: null };
    } catch (error) {
      return { reachable: false, code: error?.code ?? String(error?.responseCode ?? 'UNKNOWN') };
    }
  }
}
