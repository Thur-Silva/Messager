import { DomainError } from '../shared/domain-error.js';

/** Credencial ausente, malformada ou divergente do segredo configurado. */
export class UnauthorizedError extends DomainError {
  /** @param {string} [reason] Motivo técnico — nunca revela nada sobre o segredo. */
  constructor(reason = 'credencial ausente ou inválida') {
    super('UNAUTHORIZED', 'Credencial ausente ou inválida', { reason });
  }
}

/** Cota de requisições do chamador esgotada na janela corrente. */
export class RateLimitExceededError extends DomainError {
  /** @param {number} retryAfterSeconds */
  constructor(retryAfterSeconds) {
    super('RATE_LIMIT_EXCEEDED', 'Limite de requisições excedido', { retryAfterSeconds });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
