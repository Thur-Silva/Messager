import { InvariantViolationError } from '../../shared/domain-error.js';

/** Value Object: identidade do agregado OutboundMessage. */
export class MessageId {
  /** @param {string} value */
  constructor(value) {
    this.value = value;
    Object.freeze(this);
  }

  /** @param {unknown} raw */
  static create(raw) {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new InvariantViolationError('INVALID_MESSAGE_ID', 'MessageId não pode ser vazio');
    }
    return new MessageId(raw.trim());
  }

  /** @param {MessageId} other */
  equals(other) {
    return other instanceof MessageId && other.value === this.value;
  }

  toString() {
    return this.value;
  }

  toJSON() {
    return this.value;
  }
}
