/**
 * Erro base de todo o domínio.
 *
 * O domínio NÃO conhece HTTP: expõe apenas um `code` estável (parte do
 * contrato/linguagem ubíqua) e `details` estruturados. A tradução para status
 * HTTP é responsabilidade exclusiva da camada de apresentação
 * (`presentation/http/error-mapper.js`).
 */
export class DomainError extends Error {
  /**
   * @param {string} code    Código estável, SCREAMING_SNAKE_CASE.
   * @param {string} message Mensagem legível, segura para expor ao chamador.
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.details = details;
    Error.captureStackTrace?.(this, new.target);
  }
}

/** Violação de invariante de um Value Object / Aggregate. */
export class InvariantViolationError extends DomainError {
  constructor(code, message, details) {
    super(code, message, details);
  }
}
