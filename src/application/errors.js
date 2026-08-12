import { DomainError } from '../domain/shared/domain-error.js';

/** Erro de orquestração da camada de aplicação. */
export class ApplicationError extends DomainError {}

/** Payload da requisição não pôde ser interpretado. */
export class MalformedRequestError extends ApplicationError {
  constructor(reason) {
    super('MALFORMED_REQUEST', `Requisição malformada: ${reason}`, { reason });
  }
}

/**
 * O provedor recusou a mensagem ou o transporte falhou.
 *
 * `transient` distingue falha temporária (rede, throttling do provedor —
 * cliente deve retentar) de permanente (endereço recusado, credencial SMTP
 * inválida — retentar não resolve).
 */
export class DispatchFailedError extends ApplicationError {
  /**
   * @param {string} reason
   * @param {{ transient?: boolean, providerCode?: string|null }} [options]
   */
  constructor(reason, { transient = false, providerCode = null } = {}) {
    super('DISPATCH_FAILED', `Falha ao enviar a mensagem: ${reason}`, { reason, transient, providerCode });
    this.transient = transient;
    this.providerCode = providerCode;
  }
}

/**
 * Instância saturada: não há slot de envio disponível dentro do tempo aceitável.
 *
 * Backpressure explícito — devolver 503 rápido é sempre melhor que enfileirar
 * indefinidamente e estourar o timeout da function com o cliente pendurado.
 */
export class ServiceOverloadedError extends ApplicationError {
  /** @param {number} retryAfterSeconds */
  constructor(retryAfterSeconds = 1) {
    super('SERVICE_OVERLOADED', 'Serviço temporariamente saturado, tente novamente', { retryAfterSeconds });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
