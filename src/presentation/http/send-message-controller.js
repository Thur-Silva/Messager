import { randomUUID } from 'node:crypto';
import { SendMessageCommand } from '../../application/dtos/send-message-command.js';
import { readJsonBody } from './read-json-body.js';
import { mapErrorToHttp } from './error-mapper.js';
import { applyCors } from './cors.js';
import { sendJson, resolveRequestId, resolveClientIp, resolveHeader } from './http-response.js';
import { DomainError } from '../../domain/shared/domain-error.js';

/**
 * Adapter de entrada (Driving Adapter) do endpoint POST /api/send.
 *
 * Responsabilidade estritamente delimitada: falar HTTP. Ler headers, aplicar
 * CORS, desserializar, delegar aos casos de uso, traduzir erro em status. Não
 * há uma linha de regra de negócio aqui — trocar HTTP por gRPC, fila ou CLI é
 * escrever outro adapter ao lado deste.
 *
 * Ordem das etapas é de propósito a mais barata primeiro: método → credencial →
 * cota → corpo → domínio → rede. Um chamador sem credencial é recusado antes de
 * lermos um único byte do corpo.
 */
export class SendMessageController {
  /** @param {ReturnType<typeof import('../../infrastructure/container.js').getContainer>} container */
  constructor(container) {
    this.container = container;
  }

  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  async handle(req, res) {
    const { config, logger, authorizeCaller, sendMessage } = this.container;
    const requestId = resolveRequestId(req, randomUUID);

    applyCors(res, resolveHeader(req, 'origin') ?? undefined, config.http.allowedOrigins);
    res.setHeader('X-Request-Id', requestId);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      sendJson(
        res,
        405,
        {
          error: { code: 'METHOD_NOT_ALLOWED', message: `Método ${req.method} não permitido — use POST` },
          requestId,
        },
        { Allow: 'POST, OPTIONS' },
      );
      return;
    }

    const log = logger.child({ requestId });
    let callerId = null;

    try {
      const authorization = authorizeCaller.execute({
        headers: req.headers,
        clientIp: resolveClientIp(req),
      });
      callerId = authorization.callerId;

      res.setHeader('X-RateLimit-Limit', String(authorization.rateLimit.limit));
      res.setHeader('X-RateLimit-Remaining', String(authorization.rateLimit.remaining));

      const payload = await readJsonBody(req, config.policy.maxPayloadBytes);

      const command = SendMessageCommand.fromPayload(payload, {
        callerId,
        idempotencyKey: resolveHeader(req, 'idempotency-key'),
        correlationId: resolveHeader(req, 'x-correlation-id') ?? requestId,
      });

      const result = await sendMessage.execute(command);

      // 202 Accepted, não 200 OK: o provedor SMTP aceitou a mensagem para
      // entrega. Aceite não é prova de que chegou à caixa do destinatário —
      // prometer isso no status seria mentir para o cliente.
      sendJson(res, 202, { ok: true, ...result, requestId });
    } catch (error) {
      const { status, headers, payload, logLevel } = mapErrorToHttp(error, requestId);

      log[logLevel]('request.rejected', {
        callerId,
        status,
        code: error instanceof DomainError ? error.code : 'INTERNAL_ERROR',
        reason: error?.message,
        ...(status >= 500 && !(error instanceof DomainError) ? { stack: error?.stack } : {}),
      });

      sendJson(res, status, payload, headers);
    }
  }
}
