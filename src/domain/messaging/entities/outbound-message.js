import { MessageId } from '../value-objects/message-id.js';
import { EmailAddress } from '../value-objects/email-address.js';
import { Recipients } from '../value-objects/recipients.js';
import { Subject } from '../value-objects/subject.js';
import { MessageBody } from '../value-objects/message-body.js';
import { IllegalMessageStateError } from '../errors.js';

/** Estados do ciclo de vida da mensagem. */
export const MessageStatus = Object.freeze({
  PENDING: 'PENDING',
  SENT: 'SENT',
  FAILED: 'FAILED',
});

const ALLOWED_TRANSITIONS = Object.freeze({
  PENDING: ['SENT', 'FAILED'],
  SENT: [],
  FAILED: [],
});

/**
 * Aggregate Root do bounded context Messaging.
 *
 * Guarda a mensagem completa e válida a ser entregue e é o único ponto onde as
 * invariantes de composição são garantidas. Depois de `create`, a mensagem é
 * *sempre* enviável: nenhuma camada acima precisa revalidar nada.
 *
 * O agregado não conhece SMTP, HTTP ou nodemailer — a entrega é feita por um
 * adapter através da porta `MessageDispatcher`.
 */
export class OutboundMessage {
  #status = MessageStatus.PENDING;
  #providerMessageId = null;
  #failureReason = null;

  /**
   * @param {object} props
   * @param {MessageId} props.id
   * @param {EmailAddress} props.sender
   * @param {Recipients} props.recipients
   * @param {Subject} props.subject
   * @param {MessageBody} props.body
   * @param {EmailAddress|null} props.replyTo
   * @param {string|null} props.senderName
   * @param {Date} props.createdAt
   */
  constructor(props) {
    this.id = props.id;
    this.sender = props.sender;
    this.recipients = props.recipients;
    this.subject = props.subject;
    this.body = props.body;
    this.replyTo = props.replyTo;
    this.senderName = props.senderName;
    this.createdAt = props.createdAt;
  }

  /**
   * Fábrica do agregado. Recebe dados já convertidos em Value Objects — a
   * tradução de payload cru para VO é papel do caso de uso, não do agregado.
   *
   * @param {object} input
   * @param {MessageId} input.id
   * @param {EmailAddress} input.sender
   * @param {Recipients} input.recipients
   * @param {Subject} input.subject
   * @param {MessageBody} input.body
   * @param {Date} input.createdAt
   * @param {EmailAddress|null} [input.replyTo]
   * @param {string|null} [input.senderName]
   * @returns {OutboundMessage}
   */
  static create({ id, sender, recipients, subject, body, createdAt, replyTo = null, senderName = null }) {
    OutboundMessage.#assertType(id, MessageId, 'id');
    OutboundMessage.#assertType(sender, EmailAddress, 'sender');
    OutboundMessage.#assertType(recipients, Recipients, 'recipients');
    OutboundMessage.#assertType(subject, Subject, 'subject');
    OutboundMessage.#assertType(body, MessageBody, 'body');
    if (replyTo !== null) OutboundMessage.#assertType(replyTo, EmailAddress, 'replyTo');
    if (!(createdAt instanceof Date) || Number.isNaN(createdAt.getTime())) {
      throw new TypeError('OutboundMessage.create: "createdAt" deve ser uma Date válida');
    }

    return new OutboundMessage({ id, sender, recipients, subject, body, replyTo, senderName, createdAt });
  }

  static #assertType(value, Type, field) {
    if (!(value instanceof Type)) {
      throw new TypeError(`OutboundMessage.create: "${field}" deve ser ${Type.name}`);
    }
  }

  get status() {
    return this.#status;
  }

  get providerMessageId() {
    return this.#providerMessageId;
  }

  get failureReason() {
    return this.#failureReason;
  }

  /**
   * Registra a confirmação de aceite do provedor.
   * @param {string|null} providerMessageId
   */
  markSent(providerMessageId = null) {
    this.#transitionTo(MessageStatus.SENT);
    this.#providerMessageId = providerMessageId;
  }

  /** @param {string} reason */
  markFailed(reason) {
    this.#transitionTo(MessageStatus.FAILED);
    this.#failureReason = reason;
  }

  #transitionTo(next) {
    if (!ALLOWED_TRANSITIONS[this.#status].includes(next)) {
      throw new IllegalMessageStateError(this.#status, next);
    }
    this.#status = next;
  }

  /** Projeção para log/resposta — nunca inclui o corpo da mensagem. */
  toSummary() {
    return {
      messageId: this.id.value,
      status: this.#status,
      providerMessageId: this.#providerMessageId,
      recipientCount: this.recipients.count,
      subject: this.subject.value,
      bodyBytes: this.body.sizeInBytes,
      createdAt: this.createdAt.toISOString(),
    };
  }
}
