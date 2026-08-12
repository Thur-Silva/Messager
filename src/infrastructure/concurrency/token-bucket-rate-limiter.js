import { RateLimiter, RateLimitDecision } from '../../domain/access/ports/rate-limiter.js';

/**
 * Adapter de cota: token bucket em memória, por instância.
 *
 * Escolhido em vez de janela fixa por permitir rajada curta (uso legítimo: um
 * lote de notificações) sem abrir mão do teto de vazão sustentada.
 *
 * Complexidade O(1) por requisição, sem I/O e sem timer — o refil é calculado
 * pelo tempo decorrido, no momento do consumo.
 *
 * LIMITAÇÃO ACEITA: o estado é local à instância. Com M instâncias ativas, o
 * teto global efetivo é M × limite. É proteção contra abuso e laço infinito, não
 * cota contratual. Para cota global exata, implemente esta mesma porta sobre
 * Redis/Upstash (`INCR` + `EXPIRE`) e troque no container — nada mais muda.
 */
export class TokenBucketRateLimiter extends RateLimiter {
  #capacity;
  #refillPerMs;
  #maxKeys;
  /** @type {Map<string, { tokens: number, updatedAt: number }>} */
  #buckets = new Map();

  /**
   * @param {object} options
   * @param {number} options.ratePerMinute Vazão sustentada.
   * @param {number} options.burst         Capacidade do balde (pico instantâneo).
   * @param {import('../../domain/messaging/ports/clock.js').Clock} options.clock
   * @param {number} [options.maxKeys]     Teto de chaves rastreadas (limita memória).
   */
  constructor({ ratePerMinute, burst, clock, maxKeys = 10_000 }) {
    super();
    this.#capacity = Math.max(1, burst);
    this.#refillPerMs = ratePerMinute / 60_000;
    this.#maxKeys = maxKeys;
    this.clock = clock;
  }

  /**
   * @param {string} key
   * @param {number} [cost]
   * @returns {RateLimitDecision}
   */
  consume(key, cost = 1) {
    const now = this.clock.monotonicMs();
    // Custo maior que o balde jamais passaria: satura em vez de negar sempre.
    const effectiveCost = Math.min(Math.max(1, cost), this.#capacity);

    let bucket = this.#buckets.get(key);
    if (bucket === undefined) {
      this.#evictIfNeeded();
      bucket = { tokens: this.#capacity, updatedAt: now };
      this.#buckets.set(key, bucket);
    } else {
      const elapsed = Math.max(0, now - bucket.updatedAt);
      bucket.tokens = Math.min(this.#capacity, bucket.tokens + elapsed * this.#refillPerMs);
      bucket.updatedAt = now;
    }

    if (bucket.tokens < effectiveCost) {
      const deficit = effectiveCost - bucket.tokens;
      return new RateLimitDecision({
        allowed: false,
        remaining: 0,
        limit: this.#capacity,
        retryAfterSeconds: Math.max(1, Math.ceil(deficit / this.#refillPerMs / 1000)),
      });
    }

    bucket.tokens -= effectiveCost;
    return new RateLimitDecision({
      allowed: true,
      remaining: Math.floor(bucket.tokens),
      limit: this.#capacity,
      retryAfterSeconds: 0,
    });
  }

  /**
   * Poda preguiçosa: sem `setInterval` (que manteria o event loop vivo e
   * atrapalharia o congelamento da instância serverless). Descarta as chaves
   * mais antigas — `Map` preserva ordem de inserção.
   */
  #evictIfNeeded() {
    if (this.#buckets.size < this.#maxKeys) return;
    const toDrop = Math.ceil(this.#maxKeys * 0.1);
    let dropped = 0;
    for (const key of this.#buckets.keys()) {
      this.#buckets.delete(key);
      if (++dropped >= toDrop) break;
    }
  }
}
