import { IdempotencyStore } from '../../application/ports/idempotency-store.js';

/**
 * Adapter de idempotência em memória (escopo da instância).
 *
 * Guarda a **Promise**, não o resultado: assim N retentativas simultâneas da
 * mesma chave aguardam a mesma execução em vez de disparar N envios — o caso
 * real quando um cliente tem retry automático e a rede oscila.
 *
 * Falha não é memorizada: se o envio rejeita, a chave é liberada para que o
 * cliente possa efetivamente retentar.
 *
 * LIMITAÇÃO ACEITA: instâncias diferentes não compartilham o cache, portanto a
 * garantia é "no máximo uma vez por instância dentro do TTL". Para garantia
 * global, implemente esta porta sobre Redis (`SET key NX PX ttl`) e troque no
 * container — domínio e casos de uso não mudam.
 */
export class InMemoryIdempotencyStore extends IdempotencyStore {
  #ttlMs;
  #maxEntries;
  /** @type {Map<string, { promise: Promise<any>, expiresAt: number }>} */
  #entries = new Map();

  /**
   * @param {object} options
   * @param {number} options.ttlSeconds
   * @param {import('../../domain/messaging/ports/clock.js').Clock} options.clock
   * @param {number} [options.maxEntries]
   */
  constructor({ ttlSeconds, clock, maxEntries = 5_000 }) {
    super();
    this.#ttlMs = ttlSeconds * 1_000;
    this.#maxEntries = maxEntries;
    this.clock = clock;
  }

  /**
   * @template T
   * @param {string} key
   * @param {() => Promise<T>} factory
   * @returns {Promise<{ value: T, replayed: boolean }>}
   */
  async remember(key, factory) {
    const now = this.clock.monotonicMs();
    const existing = this.#entries.get(key);

    if (existing !== undefined && existing.expiresAt > now) {
      return { value: await existing.promise, replayed: true };
    }

    this.#prune(now);

    const promise = Promise.resolve().then(factory);
    this.#entries.set(key, { promise, expiresAt: now + this.#ttlMs });

    try {
      return { value: await promise, replayed: false };
    } catch (error) {
      // Falha não deve ficar memorizada: libera a chave para nova tentativa.
      if (this.#entries.get(key)?.promise === promise) this.#entries.delete(key);
      throw error;
    }
  }

  /** Remove expirados; se ainda estourar o teto, descarta os mais antigos. */
  #prune(now) {
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= now) this.#entries.delete(key);
    }
    while (this.#entries.size >= this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done) break;
      this.#entries.delete(oldest.value);
    }
  }

  get size() {
    return this.#entries.size;
  }
}
