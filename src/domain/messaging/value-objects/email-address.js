import { InvalidEmailAddressError } from '../errors.js';

const MAX_LENGTH = 254; // RFC 5321
const MAX_LOCAL_PART = 64;

/**
 * Sintaxe deliberadamente conservadora: rejeita qualquer caractere usável em
 * *header injection* (CR, LF, vírgula, ponto-e-vírgula, `<`, `>`, `"`).
 * Preferimos recusar um endereço exótico e válido a aceitar um vetor de ataque.
 */
const SYNTAX =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

/**
 * Value Object: endereço de e-mail válido e normalizado.
 * Imutável e comparável por valor (`equals`).
 */
export class EmailAddress {
  /** @param {string} normalized */
  constructor(normalized) {
    this.value = normalized;
    Object.freeze(this);
  }

  /**
   * @param {unknown} raw
   * @returns {EmailAddress}
   * @throws {InvalidEmailAddressError}
   */
  static create(raw) {
    if (typeof raw !== 'string') throw new InvalidEmailAddressError(raw, 'não é uma string');

    const value = raw.trim();
    if (value.length === 0) throw new InvalidEmailAddressError(raw, 'vazio');
    if (value.length > MAX_LENGTH) throw new InvalidEmailAddressError(raw, `excede ${MAX_LENGTH} caracteres`);
    if (/[\r\n\0]/.test(value)) throw new InvalidEmailAddressError(raw, 'contém caractere de controle');
    if (!SYNTAX.test(value)) throw new InvalidEmailAddressError(raw, 'sintaxe não reconhecida');

    const [localPart, domain] = value.split('@');
    if (localPart.length > MAX_LOCAL_PART) throw new InvalidEmailAddressError(raw, 'local-part muito longo');
    if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
      throw new InvalidEmailAddressError(raw, 'uso inválido de ponto no local-part');
    }

    // Domínio é case-insensitive; local-part é preservado (RFC 5321 §2.4).
    return new EmailAddress(`${localPart}@${domain.toLowerCase()}`);
  }

  /** Chave canônica para deduplicação. */
  get key() {
    return this.value.toLowerCase();
  }

  /** @param {EmailAddress} other */
  equals(other) {
    return other instanceof EmailAddress && other.key === this.key;
  }

  toString() {
    return this.value;
  }

  toJSON() {
    return this.value;
  }
}
