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

  // A Vercel pode entregar o corpo já desserializado quando o Content-Type é
  // application/json. Nesse caso a leitura do stream já ocorreu.
  if (req.body !== undefined && req.body !== null && req.body !== '') {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
    return parseJson(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body));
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
      size += chunk.length;
      if (size > limitBytes) {
        req.destroy(); // corta a conexão: não faz sentido receber o resto
        finish(reject, new PayloadTooLargeError(limitBytes));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => finish(resolve, Buffer.concat(chunks).toString('utf8'));
    const onError = (error) =>
      finish(reject, new MalformedRequestError(`falha ao ler o corpo (${error.message})`));

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}
