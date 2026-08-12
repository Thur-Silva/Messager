import { getContainer } from '../src/infrastructure/container.js';
import { SendMessageController } from '../src/presentation/http/send-message-controller.js';

/**
 * Vercel Function: POST /api/send
 *
 * Ponto de entrada mais fino possível — resolve o container (cacheado por
 * instância) e delega. A regra de negócio está no domínio, a orquestração no
 * caso de uso, o protocolo no controller.
 */

/** @type {SendMessageController|null} */
let controller = null;

export default async function handler(req, res) {
  if (controller === null) {
    try {
      controller = new SendMessageController(getContainer());
    } catch (error) {
      // Erro de configuração (variável de ambiente faltando) é problema de
      // operação, não do chamador: a mensagem precisa ser acionável no log da
      // Vercel, mas nunca vazar valor de segredo na resposta.
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'startup.configuration_failed',
          problems: error?.problems ?? [error?.message],
        }),
      );

      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        JSON.stringify({
          error: {
            code: 'CONFIGURATION_ERROR',
            message: 'Serviço mal configurado — verifique as variáveis de ambiente',
            details: { missing: error?.problems ?? [] },
          },
        }),
      );
      return;
    }
  }

  await controller.handle(req, res);
}
