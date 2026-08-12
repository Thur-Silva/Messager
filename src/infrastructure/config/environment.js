/**
 * Adapter de configuração: traduz `process.env` (mundo externo, tudo string e
 * possivelmente ausente) em um objeto validado e congelado.
 *
 * Princípio: **fail-fast na primeira invocação**. Uma variável faltando derruba
 * o endpoint com uma mensagem explícita em vez de produzir erro obscuro de SMTP
 * na centésima requisição. O resultado é cacheado no escopo do módulo — em
 * ambiente serverless isso significa uma validação por instância, não por
 * requisição.
 */

/** Erro de configuração — problema de operação, não do chamador. */
export class ConfigurationError extends Error {
  /** @param {string[]} problems */
  constructor(problems) {
    super(`Configuração inválida:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigurationError';
    this.code = 'CONFIGURATION_ERROR';
    this.problems = problems;
  }
}

const str = (env, key) => {
  const value = env[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
};

const int = (env, key, fallback, { min, max }) => {
  const raw = str(env, key);
  if (raw === undefined) return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value) || value < min || value > max) return { invalid: `${key} deve ser inteiro entre ${min} e ${max}` };
  return value;
};

/** Extrai nome de exibição e endereço de `MAIL_FROM` ("Nome <a@b.com>" ou "a@b.com"). */
const parseMailFrom = (raw, fallbackAddress) => {
  if (!raw) return { name: null, address: fallbackAddress };
  const match = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(raw);
  if (match) return { name: match[1]?.trim() || null, address: match[2].trim() };
  return { name: null, address: raw };
};

/**
 * @param {Record<string, string|undefined>} [env]
 * @returns {Readonly<object>}
 * @throws {ConfigurationError}
 */
export function loadConfiguration(env = process.env) {
  const problems = [];
  const require_ = (key, hint) => {
    const value = str(env, key);
    if (value === undefined) problems.push(`${key} é obrigatória — ${hint}`);
    return value;
  };

  const hash = require_('HASH', 'credencial que o chamador envia em Authorization: Bearer <hash>');
  const smtpUser = require_('SMTP_USER', 'ex.: ivy.emailservice@gmail.com');
  const smtpPass = require_('SMTP_PASS', 'senha de app do Google (16 caracteres), não a senha da conta');

  if (hash !== undefined && hash.length < 32) {
    problems.push('HASH deve ter ao menos 32 caracteres — gere com crypto.randomBytes(48).toString("hex")');
  }

  const numbers = {
    smtpPort: int(env, 'SMTP_PORT', 465, { min: 1, max: 65535 }),
    maxRecipients: int(env, 'MAX_RECIPIENTS', 50, { min: 1, max: 500 }),
    poolMaxConnections: int(env, 'SMTP_POOL_MAX_CONNECTIONS', 5, { min: 1, max: 50 }),
    poolMaxMessages: int(env, 'SMTP_POOL_MAX_MESSAGES', 100, { min: 1, max: 10_000 }),
    maxConcurrentSends: int(env, 'MAX_CONCURRENT_SENDS', 8, { min: 1, max: 200 }),
    queueWaitMs: int(env, 'QUEUE_WAIT_MS', 5_000, { min: 100, max: 25_000 }),
    rateLimitPerMinute: int(env, 'RATE_LIMIT_PER_MINUTE', 120, { min: 1, max: 100_000 }),
    rateLimitBurst: int(env, 'RATE_LIMIT_BURST', 30, { min: 1, max: 10_000 }),
    idempotencyTtlSeconds: int(env, 'IDEMPOTENCY_TTL_SECONDS', 900, { min: 30, max: 86_400 }),
    maxPayloadBytes: int(env, 'MAX_PAYLOAD_BYTES', 1_500_000, { min: 1_024, max: 4_500_000 }),
  };

  for (const value of Object.values(numbers)) {
    if (typeof value === 'object' && value?.invalid) problems.push(value.invalid);
  }

  if (problems.length > 0) throw new ConfigurationError(problems);

  const from = parseMailFrom(str(env, 'MAIL_FROM'), smtpUser);
  const allowedOrigins = (str(env, 'ALLOWED_ORIGINS') ?? '*')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return Object.freeze({
    credentialHash: hash,
    smtp: Object.freeze({
      host: str(env, 'SMTP_HOST') ?? 'smtp.gmail.com',
      port: numbers.smtpPort,
      secure: numbers.smtpPort === 465, // 465 = TLS implícito; 587 = STARTTLS
      user: smtpUser,
      pass: smtpPass,
      poolMaxConnections: numbers.poolMaxConnections,
      poolMaxMessages: numbers.poolMaxMessages,
    }),
    sender: Object.freeze({ address: from.address, name: from.name }),
    policy: Object.freeze({
      maxRecipients: numbers.maxRecipients,
      maxConcurrentSends: numbers.maxConcurrentSends,
      queueWaitMs: numbers.queueWaitMs,
      rateLimitPerMinute: numbers.rateLimitPerMinute,
      rateLimitBurst: numbers.rateLimitBurst,
      idempotencyTtlSeconds: numbers.idempotencyTtlSeconds,
      maxPayloadBytes: numbers.maxPayloadBytes,
      defaultReplyTo: str(env, 'DEFAULT_REPLY_TO') ?? null,
    }),
    http: Object.freeze({ allowedOrigins: Object.freeze(allowedOrigins) }),
    runtime: Object.freeze({
      logLevel: str(env, 'LOG_LEVEL') ?? 'info',
      environment: str(env, 'VERCEL_ENV') ?? str(env, 'NODE_ENV') ?? 'development',
      region: str(env, 'VERCEL_REGION') ?? 'local',
    }),
  });
}
