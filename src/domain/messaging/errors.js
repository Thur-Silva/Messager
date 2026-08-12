import { DomainError, InvariantViolationError } from '../shared/domain-error.js';

export class InvalidEmailAddressError extends InvariantViolationError {
  constructor(value, reason) {
    super('INVALID_EMAIL_ADDRESS', `Endereço de e-mail inválido: ${reason}`, {
      value: String(value ?? '').slice(0, 120),
      reason,
    });
  }
}

export class InvalidSubjectError extends InvariantViolationError {
  constructor(reason) {
    super('INVALID_SUBJECT', `Título inválido: ${reason}`, { reason });
  }
}

export class InvalidMessageBodyError extends InvariantViolationError {
  constructor(reason) {
    super('INVALID_MESSAGE_BODY', `Corpo do e-mail inválido: ${reason}`, { reason });
  }
}

export class InvalidRecipientsError extends InvariantViolationError {
  constructor(reason, details) {
    super('INVALID_RECIPIENTS', `Destinatários inválidos: ${reason}`, { reason, ...details });
  }
}

/** Transição de estado ilegal no agregado OutboundMessage. */
export class IllegalMessageStateError extends DomainError {
  constructor(from, to) {
    super('ILLEGAL_MESSAGE_STATE', `Transição de estado ilegal: ${from} -> ${to}`, { from, to });
  }
}
