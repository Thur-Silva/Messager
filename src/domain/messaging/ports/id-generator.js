/** Porta de saída: geração de identidade para o agregado OutboundMessage. */
export class IdGenerator {
  /** @returns {string} */
  next() {
    throw new Error('IdGenerator.next: não implementado');
  }
}
