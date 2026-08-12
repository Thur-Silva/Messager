import { UnauthorizedError } from '../errors.js';

/** Tamanho mínimo aceito — abaixo disso o segredo não é força-bruta-resistente. */
const MIN_LENGTH = 32;
const MAX_LENGTH = 512;

/**
 * Value Object: credencial apresentada pelo chamador (o "hash gigante" da .env).
 *
 * O VO nunca serializa o segredo: `toString`/`toJSON` devolvem um marcador
 * mascarado, para que nenhum log ou resposta de erro possa vazá-lo por acidente.
 */
export class ApiCredential {
  #secret;

  /** @param {string} secret */
  constructor(secret) {
    this.#secret = secret;
    Object.freeze(this);
  }

  /**
   * @param {unknown} raw
   * @returns {ApiCredential}
   * @throws {UnauthorizedError}
   */
  static create(raw) {
    if (typeof raw !== 'string') throw new UnauthorizedError('credencial não informada');
    const secret = raw.trim();
    if (secret.length < MIN_LENGTH) throw new UnauthorizedError('credencial curta demais');
    if (secret.length > MAX_LENGTH) throw new UnauthorizedError('credencial longa demais');
    return new ApiCredential(secret);
  }

  /**
   * Extrai a credencial dos headers aceitos: `Authorization: Bearer <hash>`
   * ou `x-api-key: <hash>`.
   * @param {Record<string, string|string[]|undefined>} headers
   */
  static fromHeaders(headers = {}) {
    const pick = (name) => {
      const value = headers[name] ?? headers[name.toLowerCase()];
      return Array.isArray(value) ? value[0] : value;
    };

    const authorization = pick('authorization');
    if (typeof authorization === 'string') {
      const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
      if (match) return ApiCredential.create(match[1]);
    }

    const apiKey = pick('x-api-key');
    if (typeof apiKey === 'string' && apiKey.trim().length > 0) return ApiCredential.create(apiKey);

    throw new UnauthorizedError('header Authorization/x-api-key ausente');
  }

  /** Acesso explícito ao segredo — restrito ao verificador de credenciais. */
  reveal() {
    return this.#secret;
  }

  toString() {
    return '[ApiCredential: ***]';
  }

  toJSON() {
    return '***';
  }
}
