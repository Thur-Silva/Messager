# Ivy Messager

API de messageria: um endpoint HTTP que envia e-mail por
`ivy.emailservice@gmail.com`, chamável por qualquer origem que apresente a
credencial definida na `.env`. Sem UI, sem banco, sem build step.

- **Stack**: Node.js 22 (ESM) em Vercel Functions — o runtime nativo da
  plataforma, o caminho mais curto para hospedar. Uma dependência de produção:
  `nodemailer`.
- **Arquitetura**: DDD / Hexagonal. Detalhes em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md),
  glossário em [`docs/UBIQUITOUS-LANGUAGE.md`](docs/UBIQUITOUS-LANGUAGE.md),
  backlog e DoD em [`docs/BACKLOG.md`](docs/BACKLOG.md).

> ### Leia antes de dimensionar
> A borda da API aguenta centenas de requisições por segundo por instância.
> **O SMTP do Gmail não**: conta gratuita entrega ~500 destinatários/dia
> (~2.000 no Workspace). Esse teto é política do provedor, não limitação de
> código. Por isso a entrega está atrás da porta `MessageDispatcher` — migrar
> para SES/Resend é escrever um adapter e mudar uma linha em
> `src/infrastructure/container.js`. Números e caminho de escala em
> [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#vazão-os-números-honestos).

## Como subir

### 1. Senha de app do Gmail

A senha da conta **não** funciona no SMTP. Com a verificação em 2 etapas ativa em
`ivy.emailservice@gmail.com`, gere uma senha de app em
<https://myaccount.google.com/apppasswords> (16 caracteres) e use-a em `SMTP_PASS`.

### 2. Credencial da API

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

96 caracteres hex. É esse valor que o chamador envia em `Authorization: Bearer`.
Mínimo aceito: 32 caracteres — abaixo disso o serviço recusa subir.

### 3. Local

```bash
cp .env.example .env      # preencha HASH, SMTP_USER, SMTP_PASS, SMTP_PORT
npm install
npm test                  # 117 testes, ~2 s, sem rede e sem SMTP
npx vercel dev            # http://localhost:3000/api/send
```

### 4. Configurar a Vercel

Nada precisa ser configurado no painel além das variáveis de ambiente — sem
framework preset, sem build command, sem output directory. O projeto é
zero-config: cada arquivo em `api/` vira uma function automaticamente.

**Versão do Node** vem de `engines.node` no `package.json` (`22.x`). Não declare
`runtime` em `vercel.json`: aquela chave é para runtimes de comunidade e exige
versão explícita — declarar `nodejs22.x` ali quebra o build com
`Function Runtimes must have a valid version`.

**Variáveis** — pelo CLI:

```bash
npx vercel login
npx vercel link

# Repita para preview e development se for usar esses ambientes
npx vercel env add HASH production
npx vercel env add SMTP_USER production
npx vercel env add SMTP_PASS production
npx vercel env add SMTP_PORT production

npx vercel deploy --prod
```

Ou pelo painel: **Project → Settings → Environment Variables**. Marque
`Production` (e `Preview`, se for testar em branch). Variável adicionada **não
afeta um deploy existente** — é preciso um novo deploy ou *Redeploy*.

Para desenvolver local com as variáveis do projeto: `npx vercel env pull .env`.

Confirme o deploy com:

```bash
curl https://<seu-deploy>.vercel.app/api/health
curl "https://<seu-deploy>.vercel.app/api/health?deep=1" -H "Authorization: Bearer $HASH"
```

O primeiro responde `200 ok` se a instância subiu configurada. O segundo valida o
SMTP de verdade — é o teste que prova que a senha de app está correta, sem gastar
um e-mail da cota diária.

### Se o deploy falhar

| Sintoma | Causa | Correção |
|---|---|---|
| `Function Runtimes must have a valid version` | `runtime` declarado em `vercel.json` para o runtime nativo | Remova a chave `runtime`; a versão vem de `engines.node` |
| `Warning: "vercel" found in project dependencies` | `vercel` como devDependency | Inofensivo — só um aviso, o build ignora |
| `500 CONFIGURATION_ERROR` no `/api/send` | Variável faltando, ou adicionada depois do último deploy | O corpo do erro lista o que falta em `details.missing`. Redeploy após adicionar |
| `422 DISPATCH_FAILED` com `EAUTH`, ou `health?deep=1` com `smtpErrorCode: EAUTH` | `SMTP_PASS` não é senha de app, senha revogada, ou 2FA desativada | Gere uma nova senha de app **na conta do `SMTP_USER`**; a senha da conta nunca funciona |
| Timeout no envio | Porta bloqueada na rota de saída | Troque `SMTP_PORT` de `465` para `587` (STARTTLS) |

## Configuração

Obrigatórias — o serviço responde `500 CONFIGURATION_ERROR` listando o que falta:

| Variável | Exemplo | Papel |
|---|---|---|
| `HASH` | `9f2c…` (≥32) | Credencial que o chamador apresenta |
| `SMTP_USER` | `ivy.emailservice@gmail.com` | Conta SMTP e remetente padrão |
| `SMTP_PASS` | `abcd efgh ijkl mnop` | Senha de app do Google |
| `SMTP_PORT` | `465` | `465` = TLS implícito, `587` = STARTTLS |

Opcionais (todas com default sensato) estão documentadas uma a uma em
[`.env.example`](.env.example): remetente exibido, origens CORS, teto de
destinatários, tamanho do pool SMTP, concorrência, cota, TTL de idempotência,
teto de payload e nível de log.

## API

### `POST /api/send`

**Headers**

| Header | Obrigatório | Uso |
|---|---|---|
| `Authorization: Bearer <HASH>` | sim¹ | Credencial |
| `x-api-key: <HASH>` | sim¹ | Alternativa ao `Authorization` |
| `Content-Type: application/json` | sim | |
| `Idempotency-Key: <sua-chave>` | recomendado | Retentar sem duplicar o envio |
| `x-correlation-id: <id>` | opcional | Amarra o log ao rastro do seu sistema |

¹ um dos dois.

**Corpo** — cada campo aceita os aliases da mesma linha:

| Campo | Aliases | Tipo | Regra |
|---|---|---|---|
| `to` | `destinatarios`, `recipients` | string ou array | ≥1 endereço. String aceita `,`/`;` |
| `subject` | `titulo`, `title`, `assunto` | string | 1–255 caracteres, sem quebra de linha |
| `body` | `corpo`, `message`, `mensagem` | string | HTML ou texto — inferido pelo conteúdo |
| `html` | `bodyHtml` | string | Tem precedência sobre `body` |
| `text` | `texto`, `bodyText` | string | Parte alternativa; derivada do HTML se ausente |
| `cc` / `bcc` | — | string ou array | Deduplicados contra `to` |
| `replyTo` | `reply_to` | string | Endereço de resposta |

O remetente **não** é aceito no corpo: vem de `MAIL_FROM`/`SMTP_USER`. Quem tem a
credencial pode enviar e-mail, não escolher de quem ele parece vir.

```bash
curl -X POST https://<seu-deploy>.vercel.app/api/send \
  -H "Authorization: Bearer $HASH" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: pedido-8842" \
  -d '{
    "to": ["cliente@exemplo.com"],
    "cc": "copia@exemplo.com",
    "subject": "Seu pedido foi confirmado",
    "html": "<h1>Obrigado!</h1><p>Pedido <b>#8842</b> confirmado.</p>"
  }'
```

**`202 Accepted`**

```json
{
  "ok": true,
  "messageId": "5f8c1e3a-...",
  "status": "SENT",
  "providerMessageId": "<...@gmail.com>",
  "recipientCount": 2,
  "accepted": ["cliente@exemplo.com", "copia@exemplo.com"],
  "rejected": [],
  "latencyMs": 87,
  "replayed": false,
  "requestId": "iad1::abc123"
}
```

`202`, não `200`: o Gmail **aceitou** a mensagem para entrega. Aceite não é prova
de chegada na caixa do destinatário — nenhuma API de e-mail pode prometer isso de
forma síncrona.

**Erros** — sempre `{ "error": { "code", "message", "details? }, "requestId" }`:

| Status | `code` | Significado | Retentar? |
|---|---|---|---|
| `400` | `MALFORMED_REQUEST`, `INVALID_*` | Payload ou invariante inválida | Não, corrija |
| `401` | `UNAUTHORIZED` | Credencial ausente ou divergente | Não |
| `405` | `METHOD_NOT_ALLOWED` | Use `POST` | Não |
| `413` | `PAYLOAD_TOO_LARGE` | Corpo acima do teto | Não |
| `422` | `DISPATCH_FAILED` | Falha **permanente** (endereço recusado, credencial SMTP inválida) | Não |
| `429` | `RATE_LIMIT_EXCEEDED` | Cota esgotada | Sim, após `Retry-After` |
| `502` | `DISPATCH_FAILED` | Falha **transiente** (rede, timeout) | Sim, após `Retry-After` |
| `503` | `SERVICE_OVERLOADED` | Instância saturada | Sim, após `Retry-After` |
| `500` | `INTERNAL_ERROR`, `CONFIGURATION_ERROR` | Problema nosso | Sim, com backoff |

`422` × `502` é distinção deliberada: no primeiro, retentar só queima cota; no
segundo, resolve. `Retry-After` acompanha `429`, `502` e `503`.

### `GET /api/health`

Sem credencial: confirma que a instância subiu e está configurada — não toca a
rede, pode ser sondado por monitor.

```bash
curl "https://<seu-deploy>.vercel.app/api/health?deep=1" -H "Authorization: Bearer $HASH"
```

Com `?deep=1` **e** credencial: faz handshake SMTP real e responde `200 ok` ou
`503 degraded` — neste caso com `checks.smtpErrorCode` dizendo **por quê**
(`EAUTH` = senha de app recusada, `ETIMEDOUT` = rede). Exige credencial porque,
sem isso, qualquer um poderia forçar handshakes contra o Gmail em laço e consumir
a cota de conexões.

## Integração: o que vale fazer

1. **Mande `Idempotency-Key`** em todo envio disparado por evento de negócio (id
   do pedido, do ticket). É o que impede que seu retry gere e-mail duplicado.
2. **Respeite `Retry-After`.** Retry cego em `429` piora a situação.
3. **Trate `422` diferente de `502`.** Um pede correção de dados, o outro pede
   paciência.
4. **Guarde o `messageId`.** Ele viaja no header `X-Ivy-Message-Id` do e-mail
   entregue e no log — é como se liga um e-mail recebido à requisição que o gerou.
5. **Não coloque o `HASH` em código de front-end.** Ele autoriza envio em nome do
   remetente; pertence a servidor.

## Estrutura

```
api/                      Vercel Functions (entrypoints finos)
src/domain/               Regra de negócio pura — sem HTTP, sem libs, sem env
  messaging/              Contexto core: OutboundMessage e seus Value Objects
  access/                 Contexto de apoio: credencial e cota
src/application/          Casos de uso, DTOs e portas de orquestração
src/infrastructure/       Adapters: SMTP, crypto, config, log + container
src/presentation/http/    Controllers, CORS, mapeamento de erro → status
tests/                    117 testes, unitários + integração (runner nativo do Node)
docs/                     Arquitetura, linguagem ubíqua, backlog
```

## Comandos

```bash
npm test          # suíte completa
npm run test:watch
npm run dev       # vercel dev
npm run deploy    # vercel deploy --prod
```
