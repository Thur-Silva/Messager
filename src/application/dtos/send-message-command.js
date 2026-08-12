import { MalformedRequestError } from '../errors.js';

/** Aliases aceitos no payload público → campo canônico do comando. */
const FIELD_ALIASES = Object.freeze({
  to: ['to', 'destinatarios', 'destinatários', 'recipients'],
  cc: ['cc'],
  bcc: ['bcc'],
  subject: ['subject', 'titulo', 'título', 'title', 'assunto'],
  body: ['body', 'corpo', 'message', 'mensagem'],
  html: ['html', 'bodyHtml'],
  text: ['text', 'texto', 'bodyText'],
  replyTo: ['replyTo', 'reply_to', 'responderPara'],
});

/**
 * DTO de entrada do caso de uso SendMessage.
 *
 * Funciona como **camada de anticorrupção**: o vocabulário externo (que aceita
 * PT/EN e variações herdadas de integrações antigas) é traduzido aqui para a
 * linguagem ubíqua do domínio. Nem o caso de uso nem o domínio sabem que
 * "titulo" e "subject" são a mesma coisa.
 */
export class SendMessageCommand {
  /** @param {object} props */
  constructor(props) {
    Object.assign(this, props);
    Object.freeze(this);
  }

  /**
   * @param {unknown} payload      Corpo JSON já desserializado.
   * @param {object} [context]
   * @param {string|null} [context.idempotencyKey]
   * @param {string|null} [context.correlationId]
   * @param {string|null} [context.callerId]
   * @returns {SendMessageCommand}
   * @throws {MalformedRequestError}
   */
  static fromPayload(payload, { idempotencyKey = null, correlationId = null, callerId = null } = {}) {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new MalformedRequestError('o corpo deve ser um objeto JSON');
    }

    const pick = (canonical) => {
      for (const alias of FIELD_ALIASES[canonical]) {
        if (payload[alias] !== undefined && payload[alias] !== null) return payload[alias];
      }
      return undefined;
    };

    return new SendMessageCommand({
      to: pick('to'),
      cc: pick('cc'),
      bcc: pick('bcc'),
      subject: pick('subject'),
      body: pick('body'),
      html: pick('html'),
      text: pick('text'),
      replyTo: pick('replyTo'),
      idempotencyKey,
      correlationId,
      callerId,
    });
  }
}
