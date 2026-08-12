import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { EmailAddress } from '../src/domain/messaging/value-objects/email-address.js';
import { Subject } from '../src/domain/messaging/value-objects/subject.js';
import { MessageBody } from '../src/domain/messaging/value-objects/message-body.js';
import { Recipients } from '../src/domain/messaging/value-objects/recipients.js';

describe('EmailAddress', () => {
  test('normaliza o domínio para minúsculas e preserva o local-part', () => {
    const address = EmailAddress.create('  Ivy.Service@GMAIL.com  ');
    assert.equal(address.value, 'Ivy.Service@gmail.com');
    assert.equal(address.key, 'ivy.service@gmail.com');
  });

  test('é imutável', () => {
    const address = EmailAddress.create('a@b.com');
    assert.throws(() => {
      address.value = 'outro@b.com';
    }, TypeError);
  });

  test('compara por valor, ignorando caixa', () => {
    assert.ok(EmailAddress.create('a@b.com').equals(EmailAddress.create('A@B.com')));
  });

  for (const invalid of [
    '',
    'sem-arroba',
    'a@b',
    'a@@b.com',
    '@b.com',
    'a@.com',
    '.a@b.com',
    'a.@b.com',
    'a..b@c.com',
    'a@b..com',
    42,
    null,
    undefined,
    {},
  ]) {
    test(`rejeita entrada inválida: ${JSON.stringify(invalid)}`, () => {
      assert.throws(() => EmailAddress.create(invalid), { code: 'INVALID_EMAIL_ADDRESS' });
    });
  }

  // Invariante de segurança: sem isso, um endereço poderia carregar headers.
  for (const attack of [
    'vitima@x.com\r\nBcc: todos@x.com',
    'vitima@x.com\nContent-Type: text/html',
    'vitima@x.com, atacante@y.com',
    'Nome <vitima@x.com>',
  ]) {
    test(`bloqueia tentativa de header injection: ${JSON.stringify(attack)}`, () => {
      assert.throws(() => EmailAddress.create(attack), { code: 'INVALID_EMAIL_ADDRESS' });
    });
  }
});

describe('Subject', () => {
  test('remove espaços nas bordas', () => {
    assert.equal(Subject.create('  Relatório mensal  ').value, 'Relatório mensal');
  });

  test('rejeita vazio, só espaços e tipo errado', () => {
    for (const invalid of ['', '   ', null, 123]) {
      assert.throws(() => Subject.create(invalid), { code: 'INVALID_SUBJECT' });
    }
  });

  test('rejeita CR/LF — o vetor clássico de header injection', () => {
    assert.throws(() => Subject.create('Oi\r\nBcc: todos@x.com'), { code: 'INVALID_SUBJECT' });
    assert.throws(() => Subject.create('Oi\nX-Spam: no'), { code: 'INVALID_SUBJECT' });
  });

  test('rejeita título acima de 255 caracteres', () => {
    assert.throws(() => Subject.create('a'.repeat(256)), { code: 'INVALID_SUBJECT' });
    assert.equal(Subject.create('a'.repeat(255)).value.length, 255);
  });
});

describe('MessageBody', () => {
  test('deriva texto alternativo a partir do HTML', () => {
    const body = MessageBody.create({ html: '<p>Olá <b>mundo</b></p><br><p>Tchau</p>' });
    assert.ok(body.isHtml);
    assert.equal(body.text, 'Olá mundo\n\nTchau');
  });

  test('não sobrescreve o texto quando ele é informado', () => {
    const body = MessageBody.create({ html: '<p>rico</p>', text: 'simples' });
    assert.equal(body.text, 'simples');
  });

  test('descarta script/style ao derivar o texto', () => {
    const body = MessageBody.create({ html: '<style>b{}</style><p>oi</p><script>alert(1)</script>' });
    assert.equal(body.text, 'oi');
  });

  test('exige html ou text', () => {
    assert.throws(() => MessageBody.create({}), { code: 'INVALID_MESSAGE_BODY' });
    assert.throws(() => MessageBody.create({ html: '   ', text: '' }), { code: 'INVALID_MESSAGE_BODY' });
  });

  test('recusa corpo acima de 1 MB', () => {
    assert.throws(() => MessageBody.create({ text: 'a'.repeat(1_000_001) }), {
      code: 'INVALID_MESSAGE_BODY',
    });
  });

  test('campo único infere HTML pelo conteúdo', () => {
    assert.ok(MessageBody.fromSingleField('<h1>oi</h1>').isHtml);
    assert.equal(MessageBody.fromSingleField('texto puro').isHtml, false);
  });
});

describe('Recipients', () => {
  test('aceita string única, lista separada por vírgula e array', () => {
    assert.equal(Recipients.create({ to: 'a@x.com' }).count, 1);
    assert.equal(Recipients.create({ to: 'a@x.com, b@x.com; c@x.com' }).count, 3);
    assert.equal(Recipients.create({ to: ['a@x.com', 'b@x.com'] }).count, 2);
  });

  test('exige ao menos um destinatário em "to"', () => {
    for (const invalid of [undefined, '', [], null]) {
      assert.throws(() => Recipients.create({ to: invalid }), { code: 'INVALID_RECIPIENTS' });
    }
  });

  test('deduplica entre to/cc/bcc mantendo a primeira ocorrência', () => {
    const recipients = Recipients.create({
      to: ['a@x.com', 'A@X.com'],
      cc: ['a@x.com', 'b@x.com'],
      bcc: ['b@x.com', 'c@x.com'],
    });

    assert.deepEqual(recipients.to.map(String), ['a@x.com']);
    assert.deepEqual(recipients.cc.map(String), ['b@x.com']);
    assert.deepEqual(recipients.bcc.map(String), ['c@x.com']);
    assert.equal(recipients.count, 3);
  });

  test('impõe o teto de destinatários', () => {
    const many = Array.from({ length: 11 }, (_, i) => `u${i}@x.com`);
    assert.throws(() => Recipients.create({ to: many }, { maxRecipients: 10 }), {
      code: 'INVALID_RECIPIENTS',
    });
    assert.equal(Recipients.create({ to: many }, { maxRecipients: 11 }).count, 11);
  });

  test('rejeita tipo inválido no campo', () => {
    assert.throws(() => Recipients.create({ to: { a: 1 } }), { code: 'INVALID_RECIPIENTS' });
  });

  test('propaga endereço inválido dentro da lista', () => {
    assert.throws(() => Recipients.create({ to: ['ok@x.com', 'quebrado'] }), {
      code: 'INVALID_EMAIL_ADDRESS',
    });
  });
});
