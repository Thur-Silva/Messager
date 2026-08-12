import { ConcurrencyGuard } from '../../application/ports/concurrency-guard.js';
import { ServiceOverloadedError } from '../../application/errors.js';

/**
 * Adapter de controle de concorrência: semáforo com fila FIFO e espera limitada.
 *
 * Por que existe: o pool SMTP tem N conexões. Sob um pico de requisições, sem
 * limite, a instância tenta abrir conexão para todas ao mesmo tempo e o provedor
 * responde `421 too many connections` — o pico inteiro falha em vez de ser
 * apenas mais lento. Com o semáforo, o excedente **espera ordenadamente** e só
 * é recusado (503 + Retry-After) se a espera passar de `maxWaitMs`.
 *
 * A ordem FIFO é intencional: evita starvation, então a latência de cauda fica
 * limitada e previsível em vez de indefinida.
 */
export class SemaphoreConcurrencyGuard extends ConcurrencyGuard {
  #capacity;
  #maxWaitMs;
  #inFlight = 0;
  /** @type {{resolve: Function, reject: Function, timer: any, settled: boolean}[]} */
  #queue = [];

  /**
   * @param {object} options
   * @param {number} options.capacity  Envios simultâneos permitidos.
   * @param {number} options.maxWaitMs Tempo máximo na fila antes de recusar.
   */
  constructor({ capacity, maxWaitMs }) {
    super();
    this.#capacity = capacity;
    this.#maxWaitMs = maxWaitMs;
  }

  /**
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  async run(task) {
    await this.#acquire();
    try {
      return await task();
    } finally {
      this.#release();
    }
  }

  stats() {
    return { inFlight: this.#inFlight, queued: this.#queue.length, capacity: this.#capacity };
  }

  #acquire() {
    if (this.#inFlight < this.#capacity) {
      this.#inFlight += 1;
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer: null, settled: false };

      waiter.timer = setTimeout(() => {
        if (waiter.settled) return;
        waiter.settled = true;
        const index = this.#queue.indexOf(waiter);
        if (index !== -1) this.#queue.splice(index, 1);
        reject(new ServiceOverloadedError(Math.max(1, Math.ceil(this.#maxWaitMs / 1000))));
      }, this.#maxWaitMs);

      // Não deve manter o event loop vivo e impedir o freeze da instância.
      waiter.timer.unref?.();
      this.#queue.push(waiter);
    });
  }

  #release() {
    // Repassa o slot direto ao próximo da fila: `inFlight` não oscila, o que
    // impede que uma requisição nova "fure" a fila entre release e acquire.
    while (this.#queue.length > 0) {
      const next = this.#queue.shift();
      if (next.settled) continue;
      next.settled = true;
      clearTimeout(next.timer);
      next.resolve();
      return;
    }
    this.#inFlight -= 1;
  }
}
