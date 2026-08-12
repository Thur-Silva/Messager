import nodemailer from 'nodemailer';

/**
 * Fábrica do transporte SMTP **com pool de conexões**.
 *
 * É aqui que se ganha ou se perde throughput. Abrir conexão SMTP custa
 * TCP + TLS + EHLO + AUTH (tipicamente 300–800 ms contra o Gmail). Sem pool,
 * cada e-mail paga esse custo inteiro; com pool, uma instância aquecida reusa a
 * conexão e o envio cai para dezenas de milissegundos.
 *
 * O transporte é criado **no escopo do módulo do container**, não por
 * requisição: em serverless, invocações na mesma instância aquecida
 * compartilham o pool.
 *
 * `rateDelta`/`rateLimit` são o freio do lado cliente — o Gmail derruba a
 * conexão de quem envia rápido demais, e é melhor nos autolimitarmos.
 */
export function createSmtpTransport(smtpConfig) {
  return nodemailer.createTransport({
    host: smtpConfig.host,
    port: smtpConfig.port,
    secure: smtpConfig.secure, // 465 = TLS implícito; 587 = STARTTLS
    auth: { user: smtpConfig.user, pass: smtpConfig.pass },

    pool: true,
    maxConnections: smtpConfig.poolMaxConnections,
    maxMessages: smtpConfig.poolMaxMessages, // recicla a conexão e evita queda por sessão longa

    rateDelta: 1_000,
    rateLimit: smtpConfig.poolMaxConnections * 4,

    // Timeouts curtos e explícitos: uma function tem tempo máximo de execução;
    // é preciso falhar antes dele para devolver erro tratado em vez de 504.
    connectionTimeout: 10_000,
    greetingTimeout: 8_000,
    socketTimeout: 20_000,

    tls: { minVersion: 'TLSv1.2', servername: smtpConfig.host },
  });
}
