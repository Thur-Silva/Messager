import { createHash } from 'node:crypto';
import { OutboundMessage } from '../../domain/messaging/entities/outbound-message.js';
import { MessageId } from '../../domain/messaging/value-objects/message-id.js';
import { EmailAddress } from '../../domain/messaging/value-objects/email-address.js';
import { Recipients } from '../../domain/messaging/value-objects/recipients.js';
import { Subject } from '../../domain/messaging/value-objects/subject.js';
import { MessageBody } from '../../domain/messaging/value-objects/message-body.js';
import { SendMessageResult } from '../dtos/send-message-result.js';

/**
 * Caso de uso central do bounded context Messaging.
 *
 * Orquestra — não decide regra de negócio (isso vive nos VOs e no agregado) e
 * não conhece protocolo (nem HTTP, nem SMTP). Toda dependência entra por porta,
 * o que permite testar o fluxo completo sem rede.
 *
 * Ordem deliberada das etapas (barato → caro):
 *   1. montar VOs e o agregado (CPU, falha rápida em 400);
 *   2. deduplicar por idempotência (memória);
 *   3. só então competir por um slot de envio e tocar a rede.
 */
export class SendMessageUseCase {
  /**
   * @param {object} deps
   * @param {import('../../domain/messaging/ports/message-dispatcher.js').MessageDispatcher} deps.dispatcher
   * @param {import('../../domain/messaging/ports/clock.js').Clock} deps.clock
   * @param {import('../../domain/messaging/ports/id-generator.js').IdGenerator} deps.idGenerator
   * @param {import('../ports/idempotency-store.js').IdempotencyStore} deps.idempotencyStore
   * @param {import('../ports/concurrency-guard.js').ConcurrencyGuard} deps.concurrencyGuard
   * @param {{ info: Function, warn: Function, error: Function }} deps.logger
   * @param {object} deps.policy
   * @param {string} deps.policy.senderAddress
   * @param {string|null} [deps.policy.senderName]
   * @param {string|null} [deps.policy.defaultReplyTo]
   * @param {number} [deps.policy.maxRecipients]
   */
  constructor({ dispatcher, clock, idGenerator, idempotencyStore, concurrencyGuard, logger, policy }) {
    this.dispatcher = dispatcher;
    this.clock = clock;
    this.idGenerator = idGenerator;
    this.idempotencyStore = idempotencyStore;
    this.concurrencyGuard = concurrencyGuard;
    this.logger = logger;
    this.policy = policy;
  }

  /**
   * @param {import('../dtos/send-message-command.js').SendMessageCommand} command
   * @returns {Promise<SendMessageResult>}
   */
  async execute(command) {
    const message = this.#buildAggregate(command);

    const key = this.#idempotencyKey(command, message);
    if (key === null) return this.#dispatch(message, command);

    const { value, replayed } = await this.idempotencyStore.remember(key, () =>
      this.#dispatch(message, command),
    );
    return replayed ? value.asReplay() : value;
  }

  /**
   * Traduz o comando em Value Objects e constrói o agregado.
   * Qualquer violação de invariante estoura aqui, antes de qualquer I/O.
   */
  #buildAggregate(command) {
    const recipients = Recipients.create(
      { to: command.to, cc: command.cc, bcc: command.bcc },
      { maxRecipients: this.policy.maxRecipients },
    );

    const subject = Subject.create(command.subject);
    const body = this.#buildBody(command);

    const replyToRaw = command.replyTo ?? this.policy.defaultReplyTo;
    const replyTo = replyToRaw ? EmailAddress.create(replyToRaw) : null;

    return OutboundMessage.create({
      id: MessageId.create(this.idGenerator.next()),
      sender: EmailAddress.create(this.policy.senderAddress),
      senderName: this.policy.senderName ?? null,
      recipients,
      subject,
      body,
      replyTo,
      createdAt: this.clock.now(),
    });
  }

  /**
   * `html`/`text` explícitos têm precedência; `body` é o atalho de campo único
   * e tem seu tipo inferido pelo conteúdo.
   */
  #buildBody(command) {
    if (command.html !== undefined || command.text !== undefined) {
      return MessageBody.create({ html: command.html, text: command.text });
    }
    return MessageBody.fromSingleField(command.body);
  }

  /**
   * A chave é escopada por chamador — dois clientes distintos usando a mesma
   * `Idempotency-Key` não podem interferir um no outro.
   */
  #idempotencyKey(command, message) {
    if (!command.idempotencyKey) return null;
    return createHash('sha256')
      .update(`${command.callerId ?? 'anonymous'}|${command.idempotencyKey}|${message.subject.value}`)
      .digest('hex');
  }

  /** Envio propriamente dito, sempre dentro de um slot do ConcurrencyGuard. */
  async #dispatch(message, command) {
    const startedAt = this.clock.monotonicMs();

    return this.concurrencyGuard.run(async () => {
      try {
        const receipt = await this.dispatcher.dispatch(message);
        message.markSent(receipt.providerMessageId);

        const latencyMs = Math.round(this.clock.monotonicMs() - startedAt);
        this.logger.info('message.sent', {
          ...message.toSummary(),
          correlationId: command.correlationId,
          callerId: command.callerId,
          latencyMs,
          rejected: receipt.rejected.length,
        });

        return new SendMessageResult({
          messageId: message.id.value,
          status: message.status,
          providerMessageId: receipt.providerMessageId,
          recipientCount: message.recipients.count,
          accepted: [...receipt.accepted],
          rejected: [...receipt.rejected],
          latencyMs,
        });
      } catch (error) {
        message.markFailed(error.message);
        this.logger.error('message.failed', {
          messageId: message.id.value,
          correlationId: command.correlationId,
          callerId: command.callerId,
          code: error.code ?? 'UNKNOWN',
          transient: error.transient ?? false,
          latencyMs: Math.round(this.clock.monotonicMs() - startedAt),
        });
        throw error;
      }
    });
  }
}
