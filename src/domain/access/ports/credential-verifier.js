/**
 * Porta de saída do contexto Access: valida a credencial apresentada contra o
 * segredo configurado.
 *
 * Contrato: a comparação deve ser **timing-safe**. Uma comparação ingênua com
 * `===` vaza o prefixo correto do segredo pelo tempo de resposta.
 */
export class CredentialVerifier {
  /**
   * @param {import('../value-objects/api-credential.js').ApiCredential} _credential
   * @returns {boolean}
   */
  verify(_credential) {
    throw new Error('CredentialVerifier.verify: não implementado');
  }
}
