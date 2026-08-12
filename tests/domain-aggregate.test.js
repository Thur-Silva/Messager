import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { OutboundMessage, MessageStatus } from '../src/domain/messaging/entities/outbound-message.js';
import { MessageId } from '../src/domain/messaging/value-objects/message-id.js';
import { EmailAddress } from '../src/domain/messaging/value-objects/email-address.js';
import { Recipients } from '../src/domain/messaging/value-objects/recipients.js';
import { Subject } from '../src/domain/messaging/value-objects/subject.js';
import { MessageBody } from '../src/domain/messaging/value-objects/message-body.js';

const build = (overrides = {}) =>
  OutboundMessage.create({
    id: MessageId.create('msg-1'),
    sender: EmailAddress.create('ivy.emailservice@gmail.com'),
    recipients: Recipients.create({ to: 'destino@x.com', cc: 'copia@x.com' }),
    subject: Subject.create('Assunto'),
    body: MessageBody.create({ text: 'corpo' }),
    createdAt: new Date('2026-08-12T10:00:00.000Z'),
    ...overrides,
  });

describe('OutboundMessage (Aggregate Root)', () => {
  test('nasce em PENDING', () => {
    assert.equal(build().status, MessageStatus.PENDING);
  });

  test('exige Value Objects, não primitivos — a fronteira do agregado é tipada', () => {
    assert.throws(() => build({ subject: 'string crua' }), TypeError);
    assert.throws(() => build({ sender: 'a@b.com' }), TypeError);
    assert.throws(() => build({ createdAt: '2026-08-12' }), TypeError);
    assert.throws(() => build({ createdAt: new Date('inválido') }), TypeError);
  });

  test('markSent registra o id do provedor', () => {
    const message = build();
    message.markSent('provider-abc');
    assert.equal(message.status, MessageStatus.SENT);
    assert.equal(message.providerMessageId, 'provider-abc');
  });

  test('markFailed registra o motivo', () => {
    const message = build();
    message.markFailed('timeout');
    assert.equal(message.status, MessageStatus.FAILED);
    assert.equal(message.failureReason, 'timeout');
  });

  test('estado terminal é terminal: nenhuma transição depois de SENT ou FAILED', () => {
    const sent = build();
    sent.markSent(null);
    assert.throws(() => sent.markSent(null), { code: 'ILLEGAL_MESSAGE_STATE' });
    assert.throws(() => sent.markFailed('x'), { code: 'ILLEGAL_MESSAGE_STATE' });

    const failed = build();
    failed.markFailed('x');
    assert.throws(() => failed.markSent(null), { code: 'ILLEGAL_MESSAGE_STATE' });
  });

  test('status é encapsulado — só muda pelos métodos de negócio', () => {
    const message = build();

    // `status` é getter sem setter sobre um campo privado: em ESM (strict mode)
    // a atribuição direta lança, em vez de falhar em silêncio.
    assert.throws(() => {
      message.status = MessageStatus.SENT;
    }, TypeError);
    assert.equal(message.status, MessageStatus.PENDING);

    // O campo privado também não é alcançável por reflexão.
    assert.ok(!Object.keys(message).includes('status'));
  });

  test('toSummary nunca expõe o corpo da mensagem', () => {
    const summary = build({ body: MessageBody.create({ text: 'segredo do cliente' }) }).toSummary();
    const serialized = JSON.stringify(summary);

    assert.ok(!serialized.includes('segredo do cliente'));
    assert.equal(summary.recipientCount, 2);
    assert.equal(summary.bodyBytes, 'segredo do cliente'.length);
  });
});
