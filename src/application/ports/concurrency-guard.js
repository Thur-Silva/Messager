/**
 * Porta de saída: limita quantos envios ocorrem simultaneamente por instância.
 *
 * O pool SMTP tem um número finito de conexões. Sem esse limite, um pico de
 * requisições abre conexões além do que o provedor aceita e a falha vira
 * cascata (`ECONNRESET` / `421 too many connections`) em vez de fila ordenada.
 */
export class ConcurrencyGuard {
  /**
   * Executa `task` dentro de um slot. Se nenhum slot liberar dentro do tempo
   * máximo de espera, deve lançar `ServiceOverloadedError`.
   *
   * @template T
   * @param {() => Promise<T>} _task
   * @returns {Promise<T>}
   */
  async run(_task) {
    throw new Error('ConcurrencyGuard.run: não implementado');
  }

  /** @returns {{ inFlight: number, queued: number, capacity: number }} */
  stats() {
    throw new Error('ConcurrencyGuard.stats: não implementado');
  }
}
