import { createHash, timingSafeEqual } from 'node:crypto';
import { CredentialVerifier } from '../../domain/access/ports/credential-verifier.js';

/**
 * Adapter de verificação de credencial.
 *
 * Duas propriedades essenciais:
 *  - **timing-safe**: comparar com `===` vaza, pelo tempo de resposta, quantos
 *    caracteres iniciais do segredo o atacante já acertou; `timingSafeEqual`
 *    consome tempo constante;
 *  - **comprimento normalizado**: `timingSafeEqual` exige buffers do mesmo
 *    tamanho e lança se diferirem — o que por si só vazaria o comprimento do
 *    segredo. Comparamos digests SHA-256 (sempre 32 bytes), então nada é
 *    revelado.
 *
 * O digest esperado é calculado uma vez na construção, não por requisição.
 */
export class Sha256CredentialVerifier extends CredentialVerifier {
  #expectedDigest;

  /** @param {string} expectedSecret Valor de `HASH` na configuração. */
  constructor(expectedSecret) {
    super();
    this.#expectedDigest = createHash('sha256').update(expectedSecret, 'utf8').digest();
  }

  /**
   * @param {import('../../domain/access/value-objects/api-credential.js').ApiCredential} credential
   * @returns {boolean}
   */
  verify(credential) {
    const presented = createHash('sha256').update(credential.reveal(), 'utf8').digest();
    return timingSafeEqual(presented, this.#expectedDigest);
  }
}
