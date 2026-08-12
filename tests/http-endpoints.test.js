/**
 * Teste de integração dos entrypoints reais da Vercel.
 *
 * Exercita `api/send.js` e `api/health.js` de ponta a ponta — container real,
 * config real, nodemailer real — por todos os caminhos que **não** tocam o SMTP.
 * É o teste que pegaria um erro de fiação no composition root, invisível para os
 * testes unitários de cada camada.
 *
 * O runner do Node dá um processo por arquivo, então mexer em `process.env` e no
 * container (singleton de módulo) aqui não contamina os outros testes.
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

const HASH = 'h'.repeat(64);

process.env.HASH = HASH;
process.env.SMTP_USER = 'ivy.emailservice@gmail.com';
process.env.SMTP_PASS = 'senha-de-app-fake';
process.env.SMTP_PORT = '465';
process.env.RATE_LIMIT_BURST = '3';
process.env.LOG_LEVEL = 'silent';

const AUTH = { authorization: `Bearer ${HASH}` };

let sendHandler;
let healthHandler;

before(async () => {
  sendHandler = (await import('../api/send.js')).default;
  healthHandler = (await import('../api/health.js')).default;
});

/** Dublê mínimo de ServerResponse. */
const makeRes = () => ({
  statusCode: 200,
  headers: {},
  payload: null,
  writableEnded: false,
  setHeader(key, value) {
    this.headers[key] = value;
  },
  end(body) {
    this.payload = body ? JSON.parse(body) : null;
    this.writableEnded = true;
  },
});

/**
 * A cota é contada por `callerId`, que deriva de credencial + IP. Dar um IP
 * próprio a cada teste isola o balde de tokens e torna o arquivo independente da
 * ordem de execução — sem isso, um teste gastaria a cota do seguinte.
 */
const call = async (handler, { method = 'POST', headers = {}, body, url = '/api/send', ip = '203.0.113.9' } = {}) => {
  const res = makeRes();
  await handler({ method, url, headers, body, socket: { remoteAddress: ip }, on() {} }, res);
  return res;
};

const sendMail = (body, { headers = AUTH, ip } = {}) => call(sendHandler, { headers, body, ip });

describe('POST /api/send (integração)', () => {
  test('recusa método diferente de POST anunciando o permitido', async () => {
    const res = await call(sendHandler, { method: 'GET' });
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.Allow, 'POST, OPTIONS');
    assert.equal(res.payload.error.code, 'METHOD_NOT_ALLOWED');
  });

  test('responde o preflight CORS sem corpo', async () => {
    const res = await call(sendHandler, { method: 'OPTIONS', headers: { origin: 'https://app.exemplo.com' } });
    assert.equal(res.statusCode, 204);
    assert.equal(res.headers['Access-Control-Allow-Methods'], 'POST, GET, OPTIONS');
  });

  test('recusa requisição sem credencial antes de olhar o corpo', async () => {
    const res = await sendMail({ to: 'a@b.com', subject: 's', body: 'x' }, { headers: {}, ip: '198.51.100.1' });
    assert.equal(res.statusCode, 401);
    assert.equal(res.payload.error.code, 'UNAUTHORIZED');
    // Sem header de rate limit: a autorização parou antes de consultar a cota.
    assert.equal(res.headers['X-RateLimit-Remaining'], undefined);
  });

  test('recusa credencial divergente', async () => {
    const res = await sendMail(
      { to: 'a@b.com', subject: 's', body: 'x' },
      { headers: { authorization: `Bearer ${'z'.repeat(64)}` }, ip: '198.51.100.2' },
    );
    assert.equal(res.statusCode, 401);
  });

  test('devolve 400 com o código da invariante violada', async () => {
    const semTitulo = await sendMail({ to: 'a@b.com', body: 'x' }, { ip: '198.51.100.3' });
    assert.equal(semTitulo.statusCode, 400);
    assert.equal(semTitulo.payload.error.code, 'INVALID_SUBJECT');

    const emailInvalido = await sendMail({ to: 'quebrado', subject: 's', body: 'x' }, { ip: '198.51.100.4' });
    assert.equal(emailInvalido.statusCode, 400);
    assert.equal(emailInvalido.payload.error.code, 'INVALID_EMAIL_ADDRESS');
  });

  test('bloqueia header injection pelo título', async () => {
    const res = await sendMail(
      { to: 'a@b.com', subject: 'Oi\r\nBcc: todos@x.com', body: 'x' },
      { ip: '198.51.100.5' },
    );
    assert.equal(res.statusCode, 400);
    assert.equal(res.payload.error.code, 'INVALID_SUBJECT');
  });

  test('toda resposta carrega requestId correlacionável', async () => {
    const res = await sendMail({ to: 'a@b.com', body: 'x' }, { ip: '198.51.100.6' });
    assert.ok(res.payload.requestId);
    assert.equal(res.headers['X-Request-Id'], res.payload.requestId);
  });

  test('informa a cota restante em cada resposta autorizada', async () => {
    const res = await sendMail({ to: 'a@b.com', body: 'x' }, { ip: '198.51.100.7' });
    assert.equal(res.headers['X-RateLimit-Limit'], '3');
    assert.equal(res.headers['X-RateLimit-Remaining'], '2');
  });

  test('esgotar a cota devolve 429 com Retry-After', async () => {
    // RATE_LIMIT_BURST=3: as três primeiras autorizadas passam da autorização
    // (e param em 400, sem tocar SMTP); a quarta é barrada na cota.
    const ip = '198.51.100.200';
    const payload = { to: 'a@b.com', subject: 's' }; // sem corpo: para em 400
    const antes = await Promise.all([
      sendMail(payload, { ip }),
      sendMail(payload, { ip }),
      sendMail(payload, { ip }),
    ]);

    for (const res of antes) assert.equal(res.statusCode, 400);

    const barrada = await sendMail(payload, { ip });
    assert.equal(barrada.statusCode, 429);
    assert.equal(barrada.payload.error.code, 'RATE_LIMIT_EXCEEDED');
    assert.ok(Number(barrada.headers['Retry-After']) >= 1);
  });
});

/**
 * Regressões de leitura do corpo.
 *
 * Estes casos existem porque a primeira versão dos testes de integração sempre
 * entregava `req.body` já desserializado — o caminho fácil, e justamente o que a
 * Vercel **não** faz quando o JSON é inválido. O defeito só apareceu em produção:
 * `POST` com `{quebrado` respondia `500 INTERNAL_ERROR` em vez de `400`.
 */
describe('leitura do corpo (integração)', () => {
  /** Reproduz o getter preguiçoso da Vercel, que lança ao desserializar. */
  const reqWithThrowingBody = (ip) => ({
    method: 'POST',
    url: '/api/send',
    headers: { ...AUTH, 'content-type': 'application/json' },
    socket: { remoteAddress: ip },
    on() {},
    get body() {
      throw new SyntaxError("Unexpected token q in JSON at position 1");
    },
  });

  /** IncomingMessage-like real: o corpo vem do stream, sem pré-desserialização. */
  const streamReq = (chunks, ip) =>
    Object.assign(Readable.from(chunks), {
      method: 'POST',
      url: '/api/send',
      headers: { ...AUTH, 'content-type': 'application/json' },
      socket: { remoteAddress: ip },
    });

  const run = async (req) => {
    const res = makeRes();
    await sendHandler(req, res);
    return res;
  };

  test('getter de corpo que lança vira 400, não 500', async () => {
    const res = await run(reqWithThrowingBody('192.0.2.1'));
    assert.equal(res.statusCode, 400);
    assert.equal(res.payload.error.code, 'MALFORMED_REQUEST');
  });

  test('corpo pré-entregue como string inválida vira 400', async () => {
    const res = await call(sendHandler, { headers: AUTH, body: '{quebrado', ip: '192.0.2.2' });
    assert.equal(res.statusCode, 400);
    assert.equal(res.payload.error.code, 'MALFORMED_REQUEST');
  });

  test('lê o corpo do stream quando chunks são Buffer', async () => {
    const res = await run(streamReq([Buffer.from('{"to":"a@b.com","body":"x"}')], '192.0.2.3'));
    // Chegou ao domínio e parou na invariante: prova que o corpo foi lido.
    assert.equal(res.statusCode, 400);
    assert.equal(res.payload.error.code, 'INVALID_SUBJECT');
  });

  test('lê o corpo do stream quando chunks são string (setEncoding no caminho)', async () => {
    const res = await run(streamReq(['{"to":"a@b.com",', '"body":"x"}'], '192.0.2.4'));
    assert.equal(res.statusCode, 400);
    assert.equal(res.payload.error.code, 'INVALID_SUBJECT');
  });

  test('corpo vazio no stream vira 400 com motivo explícito', async () => {
    const res = await run(streamReq([], '192.0.2.5'));
    assert.equal(res.statusCode, 400);
    assert.equal(res.payload.error.code, 'MALFORMED_REQUEST');
  });

  test('Content-Length acima do teto vira 413 sem ler o corpo', async () => {
    const req = streamReq(['{}'], '192.0.2.6');
    req.headers['content-length'] = '99999999';
    const res = await run(req);
    assert.equal(res.statusCode, 413);
    assert.equal(res.payload.error.code, 'PAYLOAD_TOO_LARGE');
  });
});

describe('GET /api/health (integração)', () => {
  test('checagem rasa é pública e não toca a rede', async () => {
    const res = await call(healthHandler, { method: 'GET', url: '/api/health' });

    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.status, 'ok');
    assert.equal(res.payload.sender, 'ivy.emailservice@gmail.com');
    assert.deepEqual(res.payload.concurrency, { inFlight: 0, queued: 0, capacity: 8 });
  });

  test('nunca expõe segredo na resposta', async () => {
    const res = await call(healthHandler, { method: 'GET', url: '/api/health' });
    assert.ok(!JSON.stringify(res.payload).includes(HASH));
    assert.ok(!JSON.stringify(res.payload).includes('senha-de-app-fake'));
  });

  test('checagem profunda exige credencial', async () => {
    const res = await call(healthHandler, { method: 'GET', url: '/api/health?deep=1' });
    assert.equal(res.statusCode, 401);
    assert.equal(res.payload.error.code, 'UNAUTHORIZED');
  });

  test('recusa método diferente de GET', async () => {
    const res = await call(healthHandler, { method: 'POST', url: '/api/health' });
    assert.equal(res.statusCode, 405);
  });
});
