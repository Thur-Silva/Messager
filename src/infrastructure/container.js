import { loadConfiguration } from './config/environment.js';
import { createSmtpTransport } from './email/smtp-transport-pool.js';
import { NodemailerMessageDispatcher } from './email/nodemailer-message-dispatcher.js';
import { Sha256CredentialVerifier } from './security/sha256-credential-verifier.js';
import { TokenBucketRateLimiter } from './concurrency/token-bucket-rate-limiter.js';
import { SemaphoreConcurrencyGuard } from './concurrency/semaphore-concurrency-guard.js';
import { InMemoryIdempotencyStore } from './persistence/in-memory-idempotency-store.js';
import { JsonLogger } from './observability/json-logger.js';
import { SystemClock } from './system/system-clock.js';
import { UuidIdGenerator } from './system/uuid-id-generator.js';
import { SendMessageUseCase } from '../application/use-cases/send-message.js';
import { AuthorizeCallerUseCase } from '../application/use-cases/authorize-caller.js';

/**
 * Composition Root — o único lugar do sistema onde portas são ligadas a
 * adapters concretos. Nenhuma outra camada instancia infraestrutura.
 *
 * DECISÃO DE PERFORMANCE: o grafo é montado uma vez por **instância** (cache no
 * escopo do módulo), não por requisição. Consequência direta em serverless:
 *
 *   - cold start  → valida config, monta grafo, abre conexão SMTP;
 *   - warm start  → reaproveita pool SMTP, balde de cota e cache de
 *                   idempotência. O custo por requisição é só CPU + envio.
 *
 * É o que separa ~700 ms por e-mail de ~40 ms por e-mail.
 */

/** @type {{ config: object, sendMessage: SendMessageUseCase, authorizeCaller: AuthorizeCallerUseCase, dispatcher: NodemailerMessageDispatcher, logger: JsonLogger, concurrencyGuard: SemaphoreConcurrencyGuard } | null} */
let container = null;

/**
 * @param {Record<string, string|undefined>} [env]
 * @returns {NonNullable<typeof container>}
 * @throws {import('./config/environment.js').ConfigurationError}
 */
export function getContainer(env = process.env) {
  if (container !== null) return container;

  const config = loadConfiguration(env);

  const logger = new JsonLogger({
    level: config.runtime.logLevel,
    base: {
      service: 'ivy-messager',
      env: config.runtime.environment,
      region: config.runtime.region,
    },
  });

  const clock = new SystemClock();
  const idGenerator = new UuidIdGenerator();

  const dispatcher = new NodemailerMessageDispatcher({
    transporter: createSmtpTransport(config.smtp),
    clock,
  });

  const concurrencyGuard = new SemaphoreConcurrencyGuard({
    capacity: config.policy.maxConcurrentSends,
    maxWaitMs: config.policy.queueWaitMs,
  });

  const sendMessage = new SendMessageUseCase({
    dispatcher,
    clock,
    idGenerator,
    concurrencyGuard,
    logger,
    idempotencyStore: new InMemoryIdempotencyStore({
      ttlSeconds: config.policy.idempotencyTtlSeconds,
      clock,
    }),
    policy: {
      senderAddress: config.sender.address,
      senderName: config.sender.name,
      defaultReplyTo: config.policy.defaultReplyTo,
      maxRecipients: config.policy.maxRecipients,
    },
  });

  const credentialVerifier = new Sha256CredentialVerifier(config.credentialHash);

  const authorizeCaller = new AuthorizeCallerUseCase({
    credentialVerifier,
    rateLimiter: new TokenBucketRateLimiter({
      ratePerMinute: config.policy.rateLimitPerMinute,
      burst: config.policy.rateLimitBurst,
      clock,
    }),
  });

  logger.info('container.initialized', {
    maxConcurrentSends: config.policy.maxConcurrentSends,
    poolMaxConnections: config.smtp.poolMaxConnections,
    rateLimitPerMinute: config.policy.rateLimitPerMinute,
    senderAddress: config.sender.address,
  });

  container = {
    config,
    sendMessage,
    authorizeCaller,
    credentialVerifier,
    dispatcher,
    logger,
    concurrencyGuard,
  };
  return container;
}

/** Apenas para testes: descarta o grafo cacheado. */
export function resetContainer() {
  container = null;
}
