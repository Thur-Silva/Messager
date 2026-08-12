import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { SemaphoreConcurrencyGuard } from '../src/infrastructure/concurrency/semaphore-concurrency-guard.js';
import { InMemoryIdempotencyStore } from '../src/infrastructure/persistence/in-memory-idempotency-store.js';
import { JsonLogger } from '../src/infrastructure/observability/json-logger.js';
import { loadConfiguration } from '../src/infrastructure/config/environment.js';
import { FakeClock } from './support/fakes.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('SemaphoreConcurrencyGuard', () => {
  test('nunca ultrapassa a capacidade, mas executa todas as tarefas', async () => {
    const guard = new SemaphoreConcurrencyGuard({ capacity: 3, maxWaitMs: 5_000 });
    let inFlight = 0;
    let peak = 0;
    let completed = 0;

    await Promise.all(
      Array.from({ length: 40 }, () =>
        guard.run(async () => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          await sleep(5);
          inFlight -= 1;
          completed += 1;
        }),
      ),
    );

    assert.equal(peak, 3, `pico de concorrência foi ${peak}, esperado 3`);
    assert.equal(completed, 40);
    assert.deepEqual(guard.stats(), { inFlight: 0, queued: 0, capacity: 3 });
  });

  test('recusa com SERVICE_OVERLOADED quando a espera estoura', async () => {
    const guard = new SemaphoreConcurrencyGuard({ capacity: 1, maxWaitMs: 30 });

    const holding = guard.run(() => sleep(300));
    await sleep(5);

    await assert.rejects(() => guard.run(async () => 'nunca executa'), (error) => {
      assert.equal(error.code, 'SERVICE_OVERLOADED');
      assert.ok(error.retryAfterSeconds >= 1);
      return true;
    });

    await holding;
  });

  test('libera o slot mesmo quando a tarefa lança', async () => {
    const guard = new SemaphoreConcurrencyGuard({ capacity: 1, maxWaitMs: 1_000 });

    await assert.rejects(() => guard.run(async () => { throw new Error('falha na tarefa'); }));
    assert.equal(guard.stats().inFlight, 0);
    assert.equal(await guard.run(async () => 'ok'), 'ok');
  });

  test('atende a fila em ordem FIFO — sem starvation', async () => {
    const guard = new SemaphoreConcurrencyGuard({ capacity: 1, maxWaitMs: 5_000 });
    const order = [];

    const holding = guard.run(() => sleep(30));
    await sleep(5);

    const queued = [1, 2, 3, 4].map((n) =>
      guard.run(async () => {
        order.push(n);
      }),
    );

    await Promise.all([holding, ...queued]);
    assert.deepEqual(order, [1, 2, 3, 4]);
  });

  test('desistência por timeout não rouba o slot de quem ainda espera', async () => {
    const guard = new SemaphoreConcurrencyGuard({ capacity: 1, maxWaitMs: 40 });
    const holding = guard.run(() => sleep(120));
    await sleep(5);

    const results = await Promise.allSettled([
      guard.run(async () => 'a'),
      guard.run(async () => 'b'),
    ]);

    await holding;
    // Ambos desistiram (o detentor só liberou depois do prazo), e o semáforo
    // voltou ao estado limpo — nenhum slot vazou.
    assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected']);
    assert.equal(guard.stats().inFlight, 0);
    assert.equal(guard.stats().queued, 0);
    assert.equal(await guard.run(async () => 'depois'), 'depois');
  });
});

describe('InMemoryIdempotencyStore', () => {
  test('executa a factory uma vez e marca as repetições como replay', async () => {
    const store = new InMemoryIdempotencyStore({ ttlSeconds: 60, clock: new FakeClock() });
    let calls = 0;
    const factory = async () => { calls += 1; return `resultado-${calls}`; };

    const first = await store.remember('k', factory);
    const second = await store.remember('k', factory);

    assert.equal(calls, 1);
    assert.deepEqual(first, { value: 'resultado-1', replayed: false });
    assert.deepEqual(second, { value: 'resultado-1', replayed: true });
  });

  test('expira a entrada depois do TTL', async () => {
    const clock = new FakeClock();
    const store = new InMemoryIdempotencyStore({ ttlSeconds: 10, clock });
    let calls = 0;

    await store.remember('k', async () => { calls += 1; });
    clock.advance(9_999);
    await store.remember('k', async () => { calls += 1; });
    assert.equal(calls, 1);

    clock.advance(2);
    await store.remember('k', async () => { calls += 1; });
    assert.equal(calls, 2);
  });

  test('libera a chave quando a factory rejeita', async () => {
    const store = new InMemoryIdempotencyStore({ ttlSeconds: 60, clock: new FakeClock() });

    await assert.rejects(() => store.remember('k', async () => { throw new Error('boom'); }));
    assert.equal(store.size, 0);
    assert.deepEqual(await store.remember('k', async () => 'ok'), { value: 'ok', replayed: false });
  });

  test('respeita o teto de entradas', async () => {
    const store = new InMemoryIdempotencyStore({ ttlSeconds: 600, clock: new FakeClock(), maxEntries: 10 });
    for (let i = 0; i < 100; i += 1) await store.remember(`k-${i}`, async () => i);
    assert.ok(store.size <= 10, `guardou ${store.size} entradas, esperado no máximo 10`);
  });
});

describe('JsonLogger', () => {
  const capture = () => {
    const lines = [];
    const sink = { log: (l) => lines.push(JSON.parse(l)), error: (l) => lines.push(JSON.parse(l)) };
    return { lines, sink };
  };

  test('redige corpo de e-mail e segredos em qualquer profundidade', () => {
    const { lines, sink } = capture();
    new JsonLogger({ sink }).info('message.sent', {
      subject: 'visível',
      body: 'CONTEUDO SIGILOSO',
      html: '<p>CONTEUDO SIGILOSO</p>',
      nested: { authorization: 'Bearer segredo', pass: 'senha-app' },
    });

    const [line] = lines;
    assert.equal(line.subject, 'visível');
    assert.equal(line.body, '***');
    assert.equal(line.html, '***');
    assert.equal(line.nested.authorization, '***');
    assert.equal(line.nested.pass, '***');
    assert.ok(!JSON.stringify(line).includes('SIGILOSO'));
  });

  test('filtra por nível e propaga contexto do child', () => {
    const { lines, sink } = capture();
    const logger = new JsonLogger({ level: 'warn', sink, base: { service: 'ivy' } });

    logger.info('ignorado', {});
    logger.child({ requestId: 'req-1' }).warn('considerado', {});

    assert.equal(lines.length, 1);
    assert.equal(lines[0].event, 'considerado');
    assert.equal(lines[0].requestId, 'req-1');
    assert.equal(lines[0].service, 'ivy');
  });
});

describe('loadConfiguration', () => {
  const validEnv = {
    HASH: 'h'.repeat(64),
    SMTP_USER: 'ivy.emailservice@gmail.com',
    SMTP_PASS: 'abcd efgh ijkl mnop',
    SMTP_PORT: '465',
  };

  test('aplica defaults e deriva secure a partir da porta', () => {
    const config = loadConfiguration(validEnv);

    assert.equal(config.smtp.host, 'smtp.gmail.com');
    assert.equal(config.smtp.secure, true);
    assert.equal(config.sender.address, 'ivy.emailservice@gmail.com');
    assert.equal(config.policy.maxRecipients, 50);
    assert.deepEqual(config.http.allowedOrigins, ['*']);
  });

  test('porta 587 usa STARTTLS em vez de TLS implícito', () => {
    assert.equal(loadConfiguration({ ...validEnv, SMTP_PORT: '587' }).smtp.secure, false);
  });

  test('extrai nome de exibição de MAIL_FROM', () => {
    const config = loadConfiguration({ ...validEnv, MAIL_FROM: 'Ivy Service <ivy@gmail.com>' });
    assert.equal(config.sender.name, 'Ivy Service');
    assert.equal(config.sender.address, 'ivy@gmail.com');
  });

  test('falha rápido listando TODAS as variáveis faltantes de uma vez', () => {
    assert.throws(() => loadConfiguration({}), (error) => {
      assert.equal(error.code, 'CONFIGURATION_ERROR');
      assert.equal(error.problems.length, 3);
      assert.ok(error.problems.some((p) => p.startsWith('HASH')));
      assert.ok(error.problems.some((p) => p.startsWith('SMTP_USER')));
      assert.ok(error.problems.some((p) => p.startsWith('SMTP_PASS')));
      return true;
    });
  });

  test('recusa HASH curto e número fora de faixa', () => {
    assert.throws(() => loadConfiguration({ ...validEnv, HASH: 'curto' }), { code: 'CONFIGURATION_ERROR' });
    assert.throws(() => loadConfiguration({ ...validEnv, SMTP_PORT: '99999' }), {
      code: 'CONFIGURATION_ERROR',
    });
    assert.throws(() => loadConfiguration({ ...validEnv, MAX_CONCURRENT_SENDS: 'abc' }), {
      code: 'CONFIGURATION_ERROR',
    });
  });

  test('o objeto de configuração é congelado', () => {
    const config = loadConfiguration(validEnv);
    assert.throws(() => { config.credentialHash = 'outro'; }, TypeError);
    assert.throws(() => { config.smtp.host = 'evil.com'; }, TypeError);
  });
});
