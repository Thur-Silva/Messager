/**
 * Escrita da resposta HTTP.
 *
 * `Cache-Control: no-store` é obrigatório: um proxy intermediário jamais deve
 * guardar a resposta de um envio (nem o resultado de uma checagem de saúde).
 *
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {object} payload
 * @param {Record<string,string>} [headers]
 */
export function sendJson(res, status, payload, headers = {}) {
  if (res.writableEnded) return;

  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

/**
 * Identidade da requisição para correlação ponta a ponta.
 * Reaproveita o id da própria Vercel quando existe — assim o log da aplicação e
 * o log da plataforma se cruzam sem trabalho manual.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {() => string} fallback
 */
export function resolveRequestId(req, fallback) {
  const header = req.headers['x-request-id'] ?? req.headers['x-vercel-id'];
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === 'string' && value.length > 0 ? value.slice(0, 200) : fallback();
}

/**
 * IP real do chamador. Atrás do proxy da Vercel, `socket.remoteAddress` é o
 * proxy — o cliente está no primeiro elemento de `x-forwarded-for`.
 *
 * @param {import('node:http').IncomingMessage} req
 */
export function resolveClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof raw === 'string' && raw.length > 0) return raw.split(',')[0].trim();
  return req.socket?.remoteAddress ?? 'unknown';
}

/** @param {import('node:http').IncomingMessage} req */
export function resolveHeader(req, name) {
  const value = req.headers[name];
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' && single.trim().length > 0 ? single.trim().slice(0, 200) : null;
}
