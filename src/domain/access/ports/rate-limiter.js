/**
 * Porta de saída do contexto Access: controle de cota por chamador.
 *
 * Existe para proteger o provedor de e-mail (recurso escasso e com cota diária)
 * de um cliente abusivo ou de um laço infinito em produção.
 */
export class RateLimiter {
  /**
   * @param {string} _key      Identificador do chamador (fingerprint da credencial + IP).
   * @param {number} [_cost]   Custo da operação (ex.: nº de destinatários).
   * @returns {RateLimitDecision}
   */
  consume(_key, _cost = 1) {
    throw new Error('RateLimiter.consume: não implementado');
  }
}

/** Decisão de cota: permitido ou negado com tempo de espera sugerido. */
export class RateLimitDecision {
  /**
   * @param {object} props
   * @param {boolean} props.allowed
   * @param {number} props.remaining
   * @param {number} props.retryAfterSeconds
   * @param {number} props.limit
   */
  constructor({ allowed, remaining, retryAfterSeconds, limit }) {
    this.allowed = allowed;
    this.remaining = remaining;
    this.retryAfterSeconds = retryAfterSeconds;
    this.limit = limit;
    Object.freeze(this);
  }
}
