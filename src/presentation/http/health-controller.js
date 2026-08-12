import { randomUUID } from 'node:crypto';
import { ApiCredential } from '../../domain/access/value-objects/api-credential.js';
import { applyCors } from './cors.js';
import { sendJson, resolveRequestId, resolveHeader } from './http-response.js';

/**
 * Adapter de entrada do endpoint GET /api/health.
 *
 * Dois níveis, de propósito:
 *  - **raso** (público): responde se a instância subiu e está configurada.
 *    Não toca a rede, então pode ser sondado com frequência por um monitor.
 *  - **profundo** (`?deep=1`, exige credencial): faz handshake SMTP real.
 *    Exigir credencial aqui não é burocracia — sem isso, qualquer um poderia
 *    forçar handshakes contra o Gmail em laço e consumir a cota de conexões.
 */
export class HealthController {
  /** @param {ReturnType<typeof import('../../infrastructure/container.js').getContainer>} container */
  constructor(container) {
    this.container = container;
  }

  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  async handle(req, res) {
    const { config, dispatcher, concurrencyGuard } = this.container;
    const requestId = resolveRequestId(req, randomUUID);

    applyCors(res, resolveHeader(req, 'origin') ?? undefined, config.http.allowedOrigins);
    res.setHeader('X-Request-Id', requestId);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method !== 'GET') {
      sendJson(
        res,
        405,
        { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET' }, requestId },
        { Allow: 'GET, OPTIONS' },
      );
      return;
    }

    const body = {
      status: 'ok',
      service: 'ivy-messager',
      environment: config.runtime.environment,
      region: config.runtime.region,
      sender: config.sender.address,
      concurrency: concurrencyGuard.stats(),
      requestId,
    };

    if (!HealthController.#wantsDeepCheck(req)) {
      sendJson(res, 200, body);
      return;
    }

    if (!this.#isAuthorized(req)) {
      sendJson(
        res,
        401,
        {
          error: { code: 'UNAUTHORIZED', message: 'Checagem profunda exige credencial' },
          requestId,
        },
        {},
      );
      return;
    }

    const smtp = await dispatcher.healthCheck();
    sendJson(res, smtp.reachable ? 200 : 503, {
      ...body,
      status: smtp.reachable ? 'ok' : 'degraded',
      checks: {
        smtp: smtp.reachable ? 'reachable' : 'unreachable',
        // O código só aparece na checagem autenticada, e é o que transforma
        // "está quebrado" em "a senha de app foi recusada".
        ...(smtp.code === null ? {} : { smtpErrorCode: smtp.code }),
      },
    });
  }

  static #wantsDeepCheck(req) {
    const query = req.url?.split('?')[1] ?? '';
    const value = new URLSearchParams(query).get('deep');
    return value === '1' || value === 'true';
  }

  #isAuthorized(req) {
    try {
      return this.container.credentialVerifier.verify(ApiCredential.fromHeaders(req.headers));
    } catch {
      // Credencial ausente/malformada não é exceção aqui: é simplesmente "não
      // autorizado". A checagem profunda não consome cota, então o rate limiter
      // fica de fora deste caminho de propósito.
      return false;
    }
  }
}
