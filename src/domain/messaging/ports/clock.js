/**
 * Porta de saída: fonte de tempo.
 *
 * O domínio nunca chama `new Date()` diretamente — injetar o relógio mantém os
 * casos de uso determinísticos e testáveis sem manipular o tempo global.
 */
export class Clock {
  /** @returns {Date} */
  now() {
    throw new Error('Clock.now: não implementado');
  }

  /** @returns {number} milissegundos monotônicos, para medir duração */
  monotonicMs() {
    throw new Error('Clock.monotonicMs: não implementado');
  }
}
