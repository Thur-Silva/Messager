/**
 * CORS para uma API server-to-server.
 *
 * Nota de segurança que costuma ser mal entendida: CORS **não** é controle de
 * acesso. Ele só restringe o que um navegador de terceiros pode ler; qualquer
 * curl/servidor ignora completamente esses headers. A proteção real desta API é
 * a credencial em `Authorization`. Por isso `ALLOWED_ORIGINS=*` é aceitável
 * aqui — o segredo nunca deveria estar em código de navegador de todo modo.
 *
 * @param {import('node:http').ServerResponse} res
 * @param {string|undefined} requestOrigin
 * @param {readonly string[]} allowedOrigins
 */
export function applyCors(res, requestOrigin, allowedOrigins) {
  const allowAny = allowedOrigins.includes('*');
  const origin = allowAny ? '*' : allowedOrigins.find((o) => o === requestOrigin);

  if (origin !== undefined) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    if (!allowAny) res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, x-api-key, Idempotency-Key, x-correlation-id',
  );
  res.setHeader('Access-Control-Max-Age', '86400');
}
