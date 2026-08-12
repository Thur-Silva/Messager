/**
 * HealthController isolado, com container falso.
 *
 * Não precisa de `process.env` nem de rede: o controller recebe o container por
 * injeção, então dá para exercitar a checagem profunda — inclusive o cenário de
 * SMTP degradado — sem tocar em smtp.gmail.com.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { HealthController } from '../src/presentation/http/health-controller.js';
import { FakeDispatcher, PassthroughConcurrencyGuard } from './support/fakes.js';

const HASH = 'h'.repeat(64);

const buildContainer = ({ mode = 'accept', credentialOk = true } = {}) => ({
  config: {
    sender: { address: 'ivy.emailservice@gmail.com', name: null },
    runtime: { environment: 'test', region: 'local' },
    http: { allowedOrigins: ['*'] },
  },
  dispatcher: new FakeDispatcher({ mode }),
  concurrencyGuard: new PassthroughConcurrencyGuard(),
  credentialVerifier: { verify: () => credentialOk },
});

const call = async (container, { url = '/api/health', headers = {} } = {}) => {
  const res = {
    statusCode: 200,
    headers: {},
    payload: null,
    writableEnded: false,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(body) {
      this.payload = body ? JSON.parse(body) : null;
      this.writableEnded = true;
    },
  };

  await new HealthController(container).handle({ method: 'GET', url, headers }, res);
  return res;
};

describe('HealthController — checagem profunda', () => {
  const AUTH = { authorization: `Bearer ${HASH}` };

  test('SMTP alcançável responde 200 ok, sem código de erro', async () => {
    const res = await call(buildContainer(), { url: '/api/health?deep=1', headers: AUTH });

    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.status, 'ok');
    assert.deepEqual(res.payload.checks, { smtp: 'reachable' });
  });

  test('SMTP recusado responde 503 com o código que aponta a causa', async () => {
    // Este é o teste que faltava quando a produção respondeu apenas
    // "unreachable" e não deu para saber se era credencial ou rede.
    const res = await call(buildContainer({ mode: 'permanent-error' }), {
      url: '/api/health?deep=1',
      headers: AUTH,
    });

    assert.equal(res.statusCode, 503);
    assert.equal(res.payload.status, 'degraded');
    assert.deepEqual(res.payload.checks, { smtp: 'unreachable', smtpErrorCode: 'EAUTH' });
  });

  test('aceita ?deep=true além de ?deep=1', async () => {
    const res = await call(buildContainer(), { url: '/api/health?deep=true', headers: AUTH });
    assert.equal(res.payload.checks.smtp, 'reachable');
  });

  test('credencial inválida não dispara handshake SMTP', async () => {
    const container = buildContainer({ credentialOk: false });
    const res = await call(container, { url: '/api/health?deep=1', headers: AUTH });

    assert.equal(res.statusCode, 401);
    assert.equal(container.dispatcher.callCount, 0);
  });

  test('checagem rasa não consulta o transporte', async () => {
    const container = buildContainer();
    const res = await call(container);

    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.checks, undefined);
    assert.equal(container.dispatcher.callCount, 0);
  });
});
