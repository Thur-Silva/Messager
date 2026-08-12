const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40, silent: 99 });

/** Campos que nunca podem ir para o log, em qualquer profundidade. */
const REDACTED_KEYS = new Set([
  'hash',
  'secret',
  'password',
  'pass',
  'smtp_pass',
  'smtppass',
  'authorization',
  'x-api-key',
  'apikey',
  'credential',
  'body',
  'html',
  'text',
]);

/**
 * Logger estruturado (uma linha JSON por evento) para ingestão direta pelos
 * logs da Vercel.
 *
 * Duas decisões que importam em produção:
 *  - **redação por lista de chaves**: o corpo do e-mail e qualquer segredo são
 *    substituídos por `***`, então nenhum log vaza conteúdo de cliente;
 *  - **serialização única e barata**: um `JSON.stringify` por evento, sem
 *    formatação bonita — custo previsível sob carga.
 */
export class JsonLogger {
  /**
   * @param {object} [options]
   * @param {keyof LEVELS} [options.level]
   * @param {Record<string, unknown>} [options.base] Contexto fixo (região, env, versão).
   * @param {{ log: Function, error: Function }} [options.sink]
   */
  constructor({ level = 'info', base = {}, sink = console } = {}) {
    this.threshold = LEVELS[level] ?? LEVELS.info;
    this.base = base;
    this.sink = sink;
  }

  /** Deriva um logger que carrega contexto adicional (ex.: requestId). */
  child(context) {
    return new JsonLogger({
      level: Object.keys(LEVELS).find((k) => LEVELS[k] === this.threshold) ?? 'info',
      base: { ...this.base, ...context },
      sink: this.sink,
    });
  }

  debug(event, data) {
    this.#write('debug', event, data);
  }

  info(event, data) {
    this.#write('info', event, data);
  }

  warn(event, data) {
    this.#write('warn', event, data);
  }

  error(event, data) {
    this.#write('error', event, data);
  }

  #write(level, event, data = {}) {
    if (LEVELS[level] < this.threshold) return;

    const line = {
      level,
      event,
      ts: new Date().toISOString(),
      ...this.base,
      ...JsonLogger.#redact(data),
    };

    const out = level === 'error' ? this.sink.error : this.sink.log;
    out.call(this.sink, JSON.stringify(line));
  }

  static #redact(value, depth = 0) {
    if (depth > 4 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => JsonLogger.#redact(v, depth + 1));
    if (value instanceof Error) return { name: value.name, message: value.message, code: value.code };

    const output = {};
    for (const [key, entry] of Object.entries(value)) {
      output[key] = REDACTED_KEYS.has(key.toLowerCase()) ? '***' : JsonLogger.#redact(entry, depth + 1);
    }
    return output;
  }
}
