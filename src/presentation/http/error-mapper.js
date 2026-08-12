import { DomainError } from '../../domain/shared/domain-error.js';

/**
 * Tradutor único de erro de domínio/aplicação para status HTTP.
 *
 * Concentrar isso em um mapa tem duas consequências desejadas: nenhuma camada
 * abaixo precisa conhecer HTTP, e o contrato de status da API fica auditável em
 * um só lugar.
 */
const STATUS_BY_CODE = Object.freeze({
  // 4xx — erro do chamador
  UNAUTHORIZED: 401,
  RATE_LIMIT_EXCEEDED: 429,
  MALFORMED_REQUEST: 400,
  INVALID_EMAIL_ADDRESS: 400,
  INVALID_SUBJECT: 400,
  INVALID_MESSAGE_BODY: 400,
  INVALID_RECIPIENTS: 400,
  INVALID_MESSAGE_ID: 400,
  PAYLOAD_TOO_LARGE: 413,
  METHOD_NOT_ALLOWED: 405,

  // 5xx — erro nosso ou do provedor
  ILLEGAL_MESSAGE_STATE: 500,
  CONFIGURATION_ERROR: 500,
  SERVICE_OVERLOADED: 503,
});

/**
 * @param {unknown} error
 * @param {string} requestId
 * @returns {{ status: number, headers: Record<string,string>, payload: object, logLevel: 'warn'|'error' }}
 */
export function mapErrorToHttp(error, requestId) {
  if (!(error instanceof DomainError)) {
    // Erro inesperado: nunca expor mensagem ou stack ao chamador. O detalhe vai
    // para o log estruturado, correlacionável pelo requestId devolvido.
    return {
      status: 500,
      headers: {},
      payload: {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Erro interno ao processar a requisição',
        },
        requestId,
      },
      logLevel: 'error',
    };
  }

  const status = resolveStatus(error);
  const headers = {};

  // Retry-After transforma "tente de novo" em instrução acionável e evita que o
  // cliente entre em laço agressivo de retentativa.
  const retryAfter = error.retryAfterSeconds ?? (error.details?.transient ? 5 : null);
  if (status === 429 || status === 503 || (status === 502 && retryAfter)) {
    headers['Retry-After'] = String(retryAfter ?? 5);
  }

  return {
    status,
    headers,
    payload: {
      error: {
        code: error.code,
        message: error.message,
        ...(Object.keys(error.details ?? {}).length > 0 ? { details: error.details } : {}),
      },
      requestId,
    },
    logLevel: status >= 500 ? 'error' : 'warn',
  };
}

function resolveStatus(error) {
  if (error.code === 'DISPATCH_FAILED') {
    // Falha temporária = problema no caminho até o provedor (502, retentável).
    // Falha permanente = a requisição não é entregável como está (422).
    return error.transient ? 502 : 422;
  }
  return STATUS_BY_CODE[error.code] ?? 500;
}
