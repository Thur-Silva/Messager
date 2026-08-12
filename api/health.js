import { getContainer } from '../src/infrastructure/container.js';
import { HealthController } from '../src/presentation/http/health-controller.js';

/**
 * Vercel Function: GET /api/health
 *
 * Raso e público por padrão; `?deep=1` com credencial valida o SMTP de verdade.
 */

/** @type {HealthController|null} */
let controller = null;

export default async function handler(req, res) {
  if (controller === null) {
    try {
      controller = new HealthController(getContainer());
    } catch (error) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        JSON.stringify({
          status: 'misconfigured',
          error: { code: 'CONFIGURATION_ERROR', details: { missing: error?.problems ?? [] } },
        }),
      );
      return;
    }
  }

  await controller.handle(req, res);
}
