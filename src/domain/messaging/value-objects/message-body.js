import { InvalidMessageBodyError } from '../errors.js';

/** Teto de payload por corpo. Protege memória do runtime sob alta concorrência. */
const MAX_BYTES = 1_000_000; // 1 MB

const byteLength = (s) => Buffer.byteLength(s, 'utf8');
const looksLikeHtml = (s) => /<\/?[a-z][\s\S]*>/i.test(s);

/**
 * Value Object: corpo completo do e-mail.
 *
 * Aceita HTML, texto puro ou ambos (multipart/alternative). Quando só HTML é
 * informado, deriva-se um `text` de fallback — clientes sem HTML e filtros
 * antispam penalizam mensagens sem parte textual.
 */
export class MessageBody {
  /**
   * @param {string|null} html
   * @param {string|null} text
   */
  constructor(html, text) {
    this.html = html;
    this.text = text;
    Object.freeze(this);
  }

  /**
   * @param {{ html?: unknown, text?: unknown }} input
   * @returns {MessageBody}
   * @throws {InvalidMessageBodyError}
   */
  static create({ html, text } = {}) {
    const rawHtml = MessageBody.#normalize(html, 'html');
    const rawText = MessageBody.#normalize(text, 'text');

    if (rawHtml === null && rawText === null) {
      throw new InvalidMessageBodyError('informe "html" e/ou "text"');
    }

    const total = byteLength(rawHtml ?? '') + byteLength(rawText ?? '');
    if (total > MAX_BYTES) {
      throw new InvalidMessageBodyError(`corpo excede ${MAX_BYTES} bytes (recebido: ${total})`);
    }

    return new MessageBody(rawHtml, rawText ?? (rawHtml ? MessageBody.#toPlainText(rawHtml) : null));
  }

  /**
   * Fábrica de conveniência para o campo único `body` da API pública: decide
   * entre HTML e texto pelo próprio conteúdo.
   * @param {unknown} raw
   */
  static fromSingleField(raw) {
    const value = MessageBody.#normalize(raw, 'body');
    if (value === null) throw new InvalidMessageBodyError('"body" não pode ser vazio');
    return looksLikeHtml(value) ? MessageBody.create({ html: value }) : MessageBody.create({ text: value });
  }

  static #normalize(raw, field) {
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== 'string') throw new InvalidMessageBodyError(`"${field}" deve ser string`);
    const trimmed = raw.trim();
    return trimmed.length === 0 ? null : raw;
  }

  /** Degradação simples de HTML para texto — suficiente para parte alternativa. */
  static #toPlainText(html) {
    return html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  get isHtml() {
    return this.html !== null;
  }

  get sizeInBytes() {
    return byteLength(this.html ?? '') + byteLength(this.text ?? '');
  }
}
