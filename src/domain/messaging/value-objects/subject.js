import { InvalidSubjectError } from '../errors.js';

const MAX_LENGTH = 255;

/**
 * Value Object: título (subject) do e-mail.
 *
 * Invariante de segurança: um subject é escrito em um *header* SMTP, portanto
 * CR/LF são proibidos — sem isso o chamador poderia injetar headers arbitrários
 * (Bcc, Content-Type) e transformar a API em open relay.
 */
export class Subject {
  /** @param {string} value */
  constructor(value) {
    this.value = value;
    Object.freeze(this);
  }

  /**
   * @param {unknown} raw
   * @returns {Subject}
   * @throws {InvalidSubjectError}
   */
  static create(raw) {
    if (typeof raw !== 'string') throw new InvalidSubjectError('não é uma string');

    const value = raw.trim();
    if (value.length === 0) throw new InvalidSubjectError('não pode ser vazio');
    if (value.length > MAX_LENGTH) throw new InvalidSubjectError(`excede ${MAX_LENGTH} caracteres`);
    if (/[\r\n\0]/.test(value)) throw new InvalidSubjectError('não pode conter quebra de linha (header injection)');

    return new Subject(value);
  }

  /** @param {Subject} other */
  equals(other) {
    return other instanceof Subject && other.value === this.value;
  }

  toString() {
    return this.value;
  }

  toJSON() {
    return this.value;
  }
}
