import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { SendMessageUseCase } from '../src/application/use-cases/send-message.js';
import { SendMessageCommand } from '../src/application/dtos/send-message-command.js';
import { InMemoryIdempotencyStore } from '../src/infrastructure/persistence/in-memory-idempotency-store.js';
import {
  FakeClock,
  FakeDispatcher,
  NoopIdempotencyStore,
  PassthroughConcurrencyGuard,
  SequentialIdGenerator,
  silentLogger,
  testPolicy,
} from './support/fakes.js';

const buildUseCase = (overrides = {}) => {
  const clock = overrides.clock ?? new FakeClock();
  const dispatcher = overrides.dispatcher ?? new FakeDispatcher();

  const useCase = new SendMessageUseCase({
    dispatcher,
    clock,
    idGenerator: new SequentialIdGenerator(),
    idempotencyStore: overrides.idempotencyStore ?? new NoopIdempotencyStore(),
    concurrencyGuard: overrides.concurrencyGuard ?? new PassthroughConcurrencyGuard(),
    logger: silentLogger,
    policy: { ...testPolicy, ...overrides.policy },
  });

  return { useCase, dispatcher, clock };
};

const command = (overrides = {}) =>
  SendMessageCommand.fromPayload(
    { to: 'destino@x.com', subject: 'Assunto', body: 'Corpo da mensagem', ...overrides },
    { callerId: 'caller-1', ...(overrides.$context ?? {}) },
  );

describe('SendMessageUseCase', () => {
  test('envia e devolve o resultado com id do provedor', async () => {
    const { useCase, dispatcher } = buildUseCase();
    const result = await useCase.execute(command());

    assert.equal(dispatcher.callCount, 1);
    assert.equal(result.status, 'SENT');
    assert.equal(result.messageId, 'msg-1');
    assert.equal(result.providerMessageId, 'provider-1');
    assert.deepEqual(result.accepted, ['destino@x.com']);
    assert.equal(result.replayed, false);
  });

  test('aplica o remetente da política — o chamador não escolhe quem envia', async () => {
    const { useCase, dispatcher } = buildUseCase();
    await useCase.execute(command({ from: 'atacante@evil.com' }));

    const [message] = dispatcher.dispatched;
    assert.equal(message.sender.value, 'ivy.emailservice@gmail.com');
    assert.equal(message.senderName, 'Ivy Email Service');
  });

  test('aceita o vocabulário alternativo em português', async () => {
    const { useCase, dispatcher } = buildUseCase();
    await useCase.execute(
      SendMessageCommand.fromPayload({
        destinatarios: ['a@x.com', 'b@x.com'],
        titulo: 'Título em PT',
        corpo: '<p>oi</p>',
      }),
    );

    const [message] = dispatcher.dispatched;
    assert.equal(message.subject.value, 'Título em PT');
    assert.equal(message.recipients.count, 2);
    assert.ok(message.body.isHtml);
  });

  test('html/text explícitos têm precedência sobre body', async () => {
    const { useCase, dispatcher } = buildUseCase();
    await useCase.execute(command({ body: 'ignorado', html: '<p>rico</p>', text: 'alternativo' }));

    const [message] = dispatcher.dispatched;
    assert.equal(message.body.html, '<p>rico</p>');
    assert.equal(message.body.text, 'alternativo');
  });

  test('falha de validação não chega a tocar o transporte', async () => {
    const { useCase, dispatcher } = buildUseCase();

    await assert.rejects(() => useCase.execute(command({ subject: '' })), { code: 'INVALID_SUBJECT' });
    await assert.rejects(() => useCase.execute(command({ to: 'quebrado' })), {
      code: 'INVALID_EMAIL_ADDRESS',
    });
    await assert.rejects(() => useCase.execute(command({ body: '' })), { code: 'INVALID_MESSAGE_BODY' });

    assert.equal(dispatcher.callCount, 0);
  });

  test('payload que não é objeto é recusado como MALFORMED_REQUEST', () => {
    for (const invalid of ['texto', 42, null, ['a'], undefined]) {
      assert.throws(() => SendMessageCommand.fromPayload(invalid), { code: 'MALFORMED_REQUEST' });
    }
  });

  test('respeita o teto de destinatários da política', async () => {
    const { useCase } = buildUseCase({ policy: { maxRecipients: 2 } });
    await assert.rejects(() => useCase.execute(command({ to: ['a@x.com', 'b@x.com', 'c@x.com'] })), {
      code: 'INVALID_RECIPIENTS',
    });
  });

  test('entrega parcial devolve aceitos e recusados', async () => {
    const { useCase } = buildUseCase({ dispatcher: new FakeDispatcher({ mode: 'partial' }) });
    const result = await useCase.execute(command({ to: ['a@x.com', 'b@x.com'] }));

    assert.equal(result.status, 'SENT');
    assert.deepEqual(result.accepted, ['a@x.com']);
    assert.deepEqual(result.rejected, ['b@x.com']);
  });

  test('propaga a classificação transiente da falha do provedor', async () => {
    const { useCase } = buildUseCase({ dispatcher: new FakeDispatcher({ mode: 'transient-error' }) });
    await assert.rejects(() => useCase.execute(command()), (error) => {
      assert.equal(error.code, 'DISPATCH_FAILED');
      assert.equal(error.transient, true);
      return true;
    });
  });

  test('mede latência pelo relógio injetado', async () => {
    const clock = new FakeClock();
    const dispatcher = new FakeDispatcher();
    // Avança o relógio dentro do envio para simular o tempo do provedor.
    const originalDispatch = dispatcher.dispatch.bind(dispatcher);
    dispatcher.dispatch = async (message) => {
      clock.advance(37);
      return originalDispatch(message);
    };

    const { useCase } = buildUseCase({ clock, dispatcher });
    assert.equal((await useCase.execute(command())).latencyMs, 37);
  });

  describe('idempotência', () => {
    const withStore = () => {
      const clock = new FakeClock();
      return buildUseCase({
        clock,
        idempotencyStore: new InMemoryIdempotencyStore({ ttlSeconds: 900, clock }),
      });
    };

    test('mesma chave envia uma vez e marca a repetição como replay', async () => {
      const { useCase, dispatcher } = withStore();
      const ctx = { callerId: 'caller-1', idempotencyKey: 'pedido-42' };
      const payload = { to: 'destino@x.com', subject: 'Assunto', body: 'Corpo' };

      const first = await useCase.execute(SendMessageCommand.fromPayload(payload, ctx));
      const second = await useCase.execute(SendMessageCommand.fromPayload(payload, ctx));

      assert.equal(dispatcher.callCount, 1);
      assert.equal(first.replayed, false);
      assert.equal(second.replayed, true);
      assert.equal(second.messageId, first.messageId);
    });

    test('retentativas simultâneas colapsam em um único envio', async () => {
      const { useCase, dispatcher } = withStore();
      const ctx = { callerId: 'caller-1', idempotencyKey: 'pedido-99' };
      const payload = { to: 'destino@x.com', subject: 'Assunto', body: 'Corpo' };

      const results = await Promise.all(
        Array.from({ length: 25 }, () => useCase.execute(SendMessageCommand.fromPayload(payload, ctx))),
      );

      assert.equal(dispatcher.callCount, 1);
      assert.equal(results.filter((r) => r.replayed === false).length, 1);
      assert.equal(results.filter((r) => r.replayed === true).length, 24);
    });

    test('chave não vaza entre chamadores distintos', async () => {
      const { useCase, dispatcher } = withStore();
      const payload = { to: 'destino@x.com', subject: 'Assunto', body: 'Corpo' };

      await useCase.execute(SendMessageCommand.fromPayload(payload, { callerId: 'a', idempotencyKey: 'k' }));
      await useCase.execute(SendMessageCommand.fromPayload(payload, { callerId: 'b', idempotencyKey: 'k' }));

      assert.equal(dispatcher.callCount, 2);
    });

    test('sem chave, cada requisição envia de novo', async () => {
      const { useCase, dispatcher } = withStore();
      await useCase.execute(command());
      await useCase.execute(command());
      assert.equal(dispatcher.callCount, 2);
    });

    test('falha não fica memorizada: o cliente pode retentar', async () => {
      const clock = new FakeClock();
      const dispatcher = new FakeDispatcher({ mode: 'transient-error' });
      const { useCase } = buildUseCase({
        clock,
        dispatcher,
        idempotencyStore: new InMemoryIdempotencyStore({ ttlSeconds: 900, clock }),
      });
      const ctx = { callerId: 'caller-1', idempotencyKey: 'pedido-7' };
      const payload = { to: 'destino@x.com', subject: 'Assunto', body: 'Corpo' };

      await assert.rejects(() => useCase.execute(SendMessageCommand.fromPayload(payload, ctx)));

      dispatcher.mode = 'accept';
      const retry = await useCase.execute(SendMessageCommand.fromPayload(payload, ctx));

      assert.equal(retry.status, 'SENT');
      assert.equal(retry.replayed, false);
      assert.equal(dispatcher.callCount, 2);
    });
  });
});
