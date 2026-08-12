import { EmailAddress } from './email-address.js';
import { InvalidRecipientsError } from '../errors.js';

const DEFAULT_MAX = 50;

/**
 * Value Object: conjunto de destinatários (to / cc / bcc).
 *
 * Invariantes:
 *  - ao menos um destinatário em `to`;
 *  - nenhum endereço repetido entre os três campos (o primeiro campo em que
 *    aparece — to > cc > bcc — vence: evita entrega duplicada);
 *  - total <= maxRecipients (limite operacional do provedor).
 */
export class Recipients {
  /**
   * @param {EmailAddress[]} to
   * @param {EmailAddress[]} cc
   * @param {EmailAddress[]} bcc
   */
  constructor(to, cc, bcc) {
    this.to = Object.freeze(to);
    this.cc = Object.freeze(cc);
    this.bcc = Object.freeze(bcc);
    Object.freeze(this);
  }

  /**
   * @param {{ to?: unknown, cc?: unknown, bcc?: unknown }} input
   * @param {{ maxRecipients?: number }} [policy]
   * @returns {Recipients}
   * @throws {InvalidRecipientsError}
   */
  static create({ to, cc, bcc } = {}, { maxRecipients = DEFAULT_MAX } = {}) {
    const seen = new Set();

    const parse = (raw, field, required) => {
      const list = Recipients.#toArray(raw, field);
      if (required && list.length === 0) {
        throw new InvalidRecipientsError('"to" precisa de ao menos um endereço', { field });
      }
      const parsed = [];
      for (const item of list) {
        const address = EmailAddress.create(item); // propaga InvalidEmailAddressError
        if (seen.has(address.key)) continue; // dedupe silencioso, sem falhar a requisição
        seen.add(address.key);
        parsed.push(address);
      }
      return parsed;
    };

    const parsedTo = parse(to, 'to', true);
    const parsedCc = parse(cc, 'cc', false);
    const parsedBcc = parse(bcc, 'bcc', false);

    if (parsedTo.length === 0) {
      throw new InvalidRecipientsError('"to" precisa de ao menos um endereço válido', { field: 'to' });
    }
    if (seen.size > maxRecipients) {
      throw new InvalidRecipientsError(`total de destinatários excede o limite de ${maxRecipients}`, {
        count: seen.size,
        maxRecipients,
      });
    }

    return new Recipients(parsedTo, parsedCc, parsedBcc);
  }

  static #toArray(raw, field) {
    if (raw === undefined || raw === null) return [];
    if (typeof raw === 'string') {
      // Aceita "a@x.com, b@y.com" — formato comum em integrações legadas.
      return raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    }
    if (Array.isArray(raw)) return raw;
    throw new InvalidRecipientsError(`"${field}" deve ser string ou array de strings`, { field });
  }

  get count() {
    return this.to.length + this.cc.length + this.bcc.length;
  }

  toJSON() {
    return {
      to: this.to.map(String),
      cc: this.cc.map(String),
      bcc: this.bcc.map(String),
    };
  }
}
