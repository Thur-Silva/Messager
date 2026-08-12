import { Clock } from '../../src/domain/messaging/ports/clock.js';
import { IdGenerator } from '../../src/domain/messaging/ports/id-generator.js';
import {
  MessageDispatcher,
  DispatchReceipt,
} from '../../src/domain/messaging/ports/message-dispatcher.js';
import { ConcurrencyGuard } from '../../src/application/ports/concurrency-guard.js';
import { IdempotencyStore } from '../../src/application/ports/idempotency-store.js';
import { RateLimiter, RateLimitDecision } from '../../src/domain/access/ports/rate-limiter.js';
import { DispatchFailedError } from '../../src/application/errors.js';

/**
 * Dublês de teste — um por porta.
 *
 * Que eles sejam triviais de escrever é a evidência prática de que a
 * arquitetura hexagonal está correta: o fluxo completo do caso de uso é
 * testável sem SMTP, sem rede, sem relógio real e sem `process.env`.
 */

/** Relógio controlado manualmente: torna latência e TTL determinísticos. */
export class FakeClock extends Clock {
  constructor(startMs = 1_700_000_000_000) {
    super();
    this.wallMs = startMs;
    this.monoMs = 0;
  }

  now() {
    return new Date(this.wallMs);
  }

  monotonicMs() {
    return this.monoMs;
  }

  advance(ms) {
    this.wallMs += ms;
    this.monoMs += ms;
  }
}

export class SequentialIdGenerator extends IdGenerator {
  constructor(prefix = 'msg') {
    super();
    this.prefix = prefix;
    this.counter = 0;
  }

  next() {
    this.counter += 1;
    return `${this.prefix}-${this.counter}`;
  }
}

/** Dispatcher em memória: registra o que recebeu e simula os cenários do provedor. */
export class FakeDispatcher extends MessageDispatcher {
  /**
   * @param {object} [options]
   * @param {'accept'|'reject-all'|'partial'|'transient-error'|'permanent-error'} [options.mode]
   */
  constructor({ mode = 'accept' } = {}) {
    super();
    this.mode = mode;
    this.dispatched = [];
    this.callCount = 0;
  }

  async dispatch(message) {
    this.callCount += 1;
    this.dispatched.push(message);

    const to = message.recipients.to.map(String);

    switch (this.mode) {
      case 'transient-error':
        throw new DispatchFailedError('timeout simulado', { transient: true, providerCode: 'ETIMEDOUT' });
      case 'permanent-error':
        throw new DispatchFailedError('credenciais recusadas', { transient: false, providerCode: 'EAUTH' });
      case 'reject-all':
        throw new DispatchFailedError('nenhum destinatário aceito', { transient: false });
      case 'partial':
        return new DispatchReceipt({
          providerMessageId: `provider-${this.callCount}`,
          accepted: to.slice(0, 1),
          rejected: to.slice(1),
        });
      default:
        return new DispatchReceipt({
          providerMessageId: `provider-${this.callCount}`,
          accepted: [...to, ...message.recipients.cc.map(String), ...message.recipients.bcc.map(String)],
          rejected: [],
        });
    }
  }

  async healthCheck() {
    return this.mode === 'accept'
      ? { reachable: true, code: null }
      : { reachable: false, code: 'EAUTH' };
  }
}

/** Guarda que não limita nada — isola o caso de uso da política de concorrência. */
export class PassthroughConcurrencyGuard extends ConcurrencyGuard {
  async run(task) {
    return task();
  }

  stats() {
    return { inFlight: 0, queued: 0, capacity: Infinity };
  }
}

/** Store que nunca deduplica — para testar o caminho sem idempotência. */
export class NoopIdempotencyStore extends IdempotencyStore {
  async remember(_key, factory) {
    return { value: await factory(), replayed: false };
  }
}

export class AlwaysAllowRateLimiter extends RateLimiter {
  consume() {
    return new RateLimitDecision({ allowed: true, remaining: 99, retryAfterSeconds: 0, limit: 100 });
  }
}

export class AlwaysDenyRateLimiter extends RateLimiter {
  consume() {
    return new RateLimitDecision({ allowed: false, remaining: 0, retryAfterSeconds: 7, limit: 100 });
  }
}

export const silentLogger = Object.freeze({
  debug() {},
  info() {},
  warn() {},
  error() {},
});

/** Política padrão dos testes do caso de uso. */
export const testPolicy = Object.freeze({
  senderAddress: 'ivy.emailservice@gmail.com',
  senderName: 'Ivy Email Service',
  defaultReplyTo: null,
  maxRecipients: 50,
});
