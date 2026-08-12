import { MalformedRequestError } from '../../application/errors.js';
import { DomainError } from '../../domain/shared/domain-error.js';

/** Corpo maior que o teto configurado — negado antes de ocupar memória. */
export class PayloadTooLargeError extends DomainError {
  constructor(limitBytes) {
    super('PAYLOAD_TOO_LARGE', `Corpo da requisição excede ${limitBytes} bytes`, { limitBytes });
  }
}

/**
 * Lê e desserializa o corpo JSON com **teto de bytes aplicado durante o
 * streaming**.
 *
 * O limite é checado em duas etapas — primeiro `Content-Length` (rejeita sem ler
 * nada), depois byte a byte durante a leitura (um cliente pode mentir no header
 * ou usar `Transfer-Encoding: chunked`). Sem a segunda checagem, um upload
 * gigante consumiria a memória da instância antes de qualquer validação.
 *
 * @param {import('node:http').IncomingMessage & { body?: unknown }} req
 * @param {number} limitBytes
 * @returns {Promise<unknown>}
 */
export async function readJsonBody(req, limitBytes) {
  const declared = Number.parseInt(req.headers['content-length'] ?? '', 10);
  if (!Number.isNaN(declared) && declared > limitBytes) throw new PayloadTooLargeError(limitBytes);

  // A Vercel entrega o corpo já desserializado em `req.body` quando o
  // Content-Type é application/json — e o faz por um **getter preguiçoso**: com
  // JSON malformado, o throw acontece na leitura da propriedade, não no nosso
  // `JSON.parse`. Sem este try, erro do cliente escapa como exceção inesperada
  // e vira `500 INTERNAL_ERROR` em vez de `400 MALFORMED_REQUEST`.
  // Confirmado em produção: POST com `{quebrado` respondia 500.
  let preParsed;
  try {
    preParsed = req.body;
  } catch (error) {
    throw new MalformedRequestError(`JSON inválido (${error.message})`);
  }

  if (preParsed !== undefined && preParsed !== null && preParsed !== '') {
    if (typeof preParsed === 'object' && !Buffer.isBuffer(preParsed)) return preParsed;
    return parseJson(Buffer.isBuffer(preParsed) ? preParsed.toString('utf8') : String(preParsed));
  }

  const raw = await readStream(req, limitBytes);
  if (raw.length === 0) throw new MalformedRequestError('corpo vazio — envie um objeto JSON');
  return parseJson(raw);
}

function parseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new MalformedRequestError(`JSON inválido (${error.message})`);
  }
}

function readStream(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;

    const finish = (fn, arg) => {
      if (done) return;
      done = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      fn(arg);
    };

    const onData = (chunk) => {
      // Se alguém no caminho já chamou `setEncoding`, os chunks chegam como
      // string e `Buffer.concat` lançaria TypeError — erro nosso virando 500
      // por causa de um detalhe do ambiente. Normalizamos na entrada.
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > limitBytes) {
        req.destroy(); // corta a conexão: não faz sentido receber o resto
        finish(reject, new PayloadTooLargeError(limitBytes));
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = () => finish(resolve, Buffer.concat(chunks).toString('utf8'));
    const onError = (error) =>
      finish(reject, new MalformedRequestError(`falha ao ler o corpo (${error.message})`));

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}
