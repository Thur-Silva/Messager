/**
 * Porta de saída: memória de requisições já processadas.
 *
 * Resolve dois problemas de produção sob alta carga:
 *  1. **Replay** — o cliente retenta (timeout de rede, retry automático) e não
 *     queremos disparar o mesmo e-mail duas vezes;
 *  2. **Thundering herd** — N retentativas simultâneas da mesma chave devem
 *     colapsar em UMA execução, não em N.
 *
 * Por isso a interface é `remember(key, factory)` e não `get`/`set`: a própria
 * porta é responsável por deduplicar chamadas em voo.
 */
export class IdempotencyStore {
  /**
   * @template T
   * @param {string} _key
   * @param {() => Promise<T>} _factory Executado apenas se a chave for nova.
   * @returns {Promise<{ value: T, replayed: boolean }>}
   */
  async remember(_key, _factory) {
    throw new Error('IdempotencyStore.remember: não implementado');
  }
}
