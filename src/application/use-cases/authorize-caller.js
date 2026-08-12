import { createHash } from 'node:crypto';
import { ApiCredential } from '../../domain/access/value-objects/api-credential.js';
import { UnauthorizedError, RateLimitExceededError } from '../../domain/access/errors.js';

/**
 * Caso de uso do contexto Access: autoriza o chamador.
 *
 * Executa antes de qualquer trabalho caro. É 100% CPU-bound (hash + contador em
 * memória, zero I/O), então rejeitar um chamador inválido custa microssegundos —
 * requisito para aguentar carga alta sem que o abuso consuma recursos reais.
 */
export class AuthorizeCallerUseCase {
  /**
   * @param {object} deps
   * @param {import('../../domain/access/ports/credential-verifier.js').CredentialVerifier} deps.credentialVerifier
   * @param {import('../../domain/access/ports/rate-limiter.js').RateLimiter} deps.rateLimiter
   */
  constructor({ credentialVerifier, rateLimiter }) {
    this.credentialVerifier = credentialVerifier;
    this.rateLimiter = rateLimiter;
  }

  /**
   * @param {object} input
   * @param {Record<string, string|string[]|undefined>} input.headers
   * @param {string} [input.clientIp]
   * @param {number} [input.cost] Custo da operação para a cota (ex.: nº de destinatários).
   * @returns {{ callerId: string, rateLimit: import('../../domain/access/ports/rate-limiter.js').RateLimitDecision }}
   * @throws {UnauthorizedError|RateLimitExceededError}
   */
  execute({ headers, clientIp = 'unknown', cost = 1 }) {
    const credential = ApiCredential.fromHeaders(headers);

    if (!this.credentialVerifier.verify(credential)) {
      throw new UnauthorizedError('credencial divergente');
    }

    // Identidade opaca do chamador: rastreável em log, impossível de reverter
    // para o segredo. O IP entra na chave para que um vazamento de credencial
    // não permita a um único host consumir a cota de todos.
    const callerId = createHash('sha256')
      .update(`${credential.reveal()}|${clientIp}`)
      .digest('hex')
      .slice(0, 16);

    const decision = this.rateLimiter.consume(callerId, cost);
    if (!decision.allowed) {
      throw new RateLimitExceededError(decision.retryAfterSeconds);
    }

    return { callerId, rateLimit: decision };
  }
}
