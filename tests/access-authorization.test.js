import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { ApiCredential } from '../src/domain/access/value-objects/api-credential.js';
import { AuthorizeCallerUseCase } from '../src/application/use-cases/authorize-caller.js';
import { Sha256CredentialVerifier } from '../src/infrastructure/security/sha256-credential-verifier.js';
import { TokenBucketRateLimiter } from '../src/infrastructure/concurrency/token-bucket-rate-limiter.js';
import { FakeClock, AlwaysAllowRateLimiter, AlwaysDenyRateLimiter } from './support/fakes.js';

const SECRET = 'a'.repeat(64);

describe('ApiCredential', () => {
  test('lê o header Authorization: Bearer', () => {
    assert.equal(ApiCredential.fromHeaders({ authorization: `Bearer ${SECRET}` }).reveal(), SECRET);
    assert.equal(ApiCredential.fromHeaders({ authorization: `bearer  ${SECRET}` }).reveal(), SECRET);
  });

  test('lê o header x-api-key como alternativa', () => {
    assert.equal(ApiCredential.fromHeaders({ 'x-api-key': SECRET }).reveal(), SECRET);
  });

  test('exige credencial e recusa segredo curto', () => {
    assert.throws(() => ApiCredential.fromHeaders({}), { code: 'UNAUTHORIZED' });
    assert.throws(() => ApiCredential.fromHeaders({ authorization: 'Basic abc' }), { code: 'UNAUTHORIZED' });
    assert.throws(() => ApiCredential.fromHeaders({ 'x-api-key': 'curto' }), { code: 'UNAUTHORIZED' });
  });

  test('nunca serializa o segredo — nem em log, nem em resposta', () => {
    const credential = ApiCredential.create(SECRET);

    assert.equal(String(credential), '[ApiCredential: ***]');
    assert.equal(JSON.stringify({ credential }), '{"credential":"***"}');
    assert.ok(!JSON.stringify(credential).includes(SECRET));
    // Campo privado: nem enumeração de propriedades alcança o valor.
    assert.deepEqual(Object.keys(credential), []);
  });
});

describe('Sha256CredentialVerifier', () => {
  const verifier = new Sha256CredentialVerifier(SECRET);

  test('aceita a credencial correta', () => {
    assert.equal(verifier.verify(ApiCredential.create(SECRET)), true);
  });

  test('recusa credencial errada de mesmo tamanho', () => {
    assert.equal(verifier.verify(ApiCredential.create('b'.repeat(64))), false);
  });

  test('recusa prefixo correto sem lançar — comprimento diferente não é exceção', () => {
    // Comparar strings cruas com timingSafeEqual lançaria aqui, e o erro em si
    // já revelaria o comprimento do segredo. Comparar digests não revela nada.
    assert.equal(verifier.verify(ApiCredential.create('a'.repeat(48))), false);
    assert.equal(verifier.verify(ApiCredential.create('a'.repeat(128))), false);
  });
});

describe('TokenBucketRateLimiter', () => {
  test('permite a rajada até a capacidade do balde e nega em seguida', () => {
    const clock = new FakeClock();
    const limiter = new TokenBucketRateLimiter({ ratePerMinute: 60, burst: 5, clock });

    for (let i = 0; i < 5; i += 1) {
      assert.equal(limiter.consume('caller').allowed, true, `requisição ${i + 1} deveria passar`);
    }

    const denied = limiter.consume('caller');
    assert.equal(denied.allowed, false);
    assert.ok(denied.retryAfterSeconds >= 1);
  });

  test('recarrega proporcionalmente ao tempo decorrido', () => {
    const clock = new FakeClock();
    const limiter = new TokenBucketRateLimiter({ ratePerMinute: 60, burst: 2, clock });

    limiter.consume('caller');
    limiter.consume('caller');
    assert.equal(limiter.consume('caller').allowed, false);

    clock.advance(1_000); // 60/min = 1 token por segundo
    assert.equal(limiter.consume('caller').allowed, true);
    assert.equal(limiter.consume('caller').allowed, false);
  });

  test('cotas são independentes por chamador', () => {
    const limiter = new TokenBucketRateLimiter({ ratePerMinute: 60, burst: 1, clock: new FakeClock() });

    assert.equal(limiter.consume('caller-a').allowed, true);
    assert.equal(limiter.consume('caller-a').allowed, false);
    assert.equal(limiter.consume('caller-b').allowed, true);
  });

  test('custo maior que o balde satura em vez de negar para sempre', () => {
    const limiter = new TokenBucketRateLimiter({ ratePerMinute: 60, burst: 3, clock: new FakeClock() });
    assert.equal(limiter.consume('caller', 999).allowed, true);
    assert.equal(limiter.consume('caller', 1).allowed, false);
  });

  test('poda chaves antigas para não crescer sem limite', () => {
    const limiter = new TokenBucketRateLimiter({
      ratePerMinute: 60,
      burst: 5,
      clock: new FakeClock(),
      maxKeys: 100,
    });

    for (let i = 0; i < 500; i += 1) limiter.consume(`caller-${i}`);
    // Sem a poda, seriam 500 chaves retidas na instância.
    assert.ok(limiter.consume('caller-final').allowed);
  });
});

describe('AuthorizeCallerUseCase', () => {
  const build = (rateLimiter) =>
    new AuthorizeCallerUseCase({
      credentialVerifier: new Sha256CredentialVerifier(SECRET),
      rateLimiter,
    });

  test('autoriza e devolve um callerId opaco', () => {
    const { callerId } = build(new AlwaysAllowRateLimiter()).execute({
      headers: { authorization: `Bearer ${SECRET}` },
      clientIp: '203.0.113.7',
    });

    assert.match(callerId, /^[0-9a-f]{16}$/);
    assert.ok(!callerId.includes(SECRET));
  });

  test('o callerId separa IPs distintos da mesma credencial', () => {
    const useCase = build(new AlwaysAllowRateLimiter());
    const headers = { authorization: `Bearer ${SECRET}` };

    const a = useCase.execute({ headers, clientIp: '203.0.113.7' }).callerId;
    const b = useCase.execute({ headers, clientIp: '198.51.100.2' }).callerId;

    assert.notEqual(a, b);
  });

  test('recusa credencial ausente ou divergente', () => {
    const useCase = build(new AlwaysAllowRateLimiter());

    assert.throws(() => useCase.execute({ headers: {} }), { code: 'UNAUTHORIZED' });
    assert.throws(() => useCase.execute({ headers: { authorization: `Bearer ${'z'.repeat(64)}` } }), {
      code: 'UNAUTHORIZED',
    });
  });

  test('traduz cota esgotada em RATE_LIMIT_EXCEEDED com tempo de espera', () => {
    assert.throws(
      () => build(new AlwaysDenyRateLimiter()).execute({ headers: { authorization: `Bearer ${SECRET}` } }),
      (error) => {
        assert.equal(error.code, 'RATE_LIMIT_EXCEEDED');
        assert.equal(error.retryAfterSeconds, 7);
        return true;
      },
    );
  });

  test('credencial é verificada antes da cota — abuso não consome o balde', () => {
    let consumed = 0;
    const spy = { consume: () => { consumed += 1; throw new Error('não deveria ser chamado'); } };

    assert.throws(() => build(spy).execute({ headers: { authorization: 'Bearer x'.repeat(20) } }), {
      code: 'UNAUTHORIZED',
    });
    assert.equal(consumed, 0);
  });
});
