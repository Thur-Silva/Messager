# Arquitetura

## A regra que sustenta tudo

**As dependências apontam só para dentro.** Camada de fora conhece a de dentro;
nunca o contrário.

```
   ┌─────────────────────────────────────────────────────────────┐
   │  api/                    Vercel Functions (entrypoints)     │
   │  src/presentation/       HTTP: controllers, CORS, mapper     │  ← sabe HTTP
   ├─────────────────────────────────────────────────────────────┤
   │  src/application/        Casos de uso, DTOs, portas          │  ← orquestra
   ├─────────────────────────────────────────────────────────────┤
   │  src/domain/             VOs, Agregado, invariantes, portas  │  ← decide
   ├─────────────────────────────────────────────────────────────┤
   │  src/infrastructure/     Adapters: SMTP, crypto, env, log    │  ← executa
   └─────────────────────────────────────────────────────────────┘
              infraestrutura implementa portas do domínio,
              nunca é importada por ele
```

Como verificar que a regra vale (deve retornar vazio):

```bash
# O domínio não conhece bibliotecas, HTTP nem process.env
grep -rn "nodemailer\|process.env\|require(" src/domain/
# O domínio não importa camadas de fora
grep -rn "infrastructure\|presentation\|application" src/domain/
```

A consequência prática: **os 106 testes rodam em ~1,2 s sem rede e sem SMTP**. Não
porque escrevemos mocks elaborados — porque não há nada para mockar. Cada dublê em
`tests/support/fakes.js` tem menos de 20 linhas.

`tests/http-endpoints.test.js` fecha o outro lado: exercita `api/send.js` e
`api/health.js` com o container **real** (config, nodemailer, controllers) por
todos os caminhos que não tocam o SMTP. É o teste que pega erro de fiação no
composition root — o defeito que passa por baixo de qualquer teste unitário de
camada isolada.

## Mapa de portas e adapters

Cada porta é uma decisão de "isso vai mudar um dia". Trocar o item da direita não
toca em nada à esquerda.

| Porta (interface) | Camada | Adapter atual | Substituto natural |
|---|---|---|---|
| `MessageDispatcher` | domain | `NodemailerMessageDispatcher` (SMTP Gmail) | SES, Resend, Postmark, QStash |
| `CredentialVerifier` | domain | `Sha256CredentialVerifier` (timing-safe) | JWT, mTLS, chave por cliente |
| `RateLimiter` | domain | `TokenBucketRateLimiter` (memória) | Upstash Redis (`INCR`+`EXPIRE`) |
| `Clock` | domain | `SystemClock` | `FakeClock` (já usado nos testes) |
| `IdGenerator` | domain | `UuidIdGenerator` | ULID/Snowflake |
| `IdempotencyStore` | application | `InMemoryIdempotencyStore` | Redis (`SET NX PX`) |
| `ConcurrencyGuard` | application | `SemaphoreConcurrencyGuard` | fila externa |

`src/infrastructure/container.js` é o **único** lugar onde as duas colunas se
encontram. Trocar de provedor de e-mail é: escrever o adapter, mudar uma linha no
container. Domínio, casos de uso, testes de domínio e contrato HTTP: intactos.

## Ciclo de vida de uma requisição

Ordenado do mais barato ao mais caro, de propósito — o trabalho pesado só começa
quando tudo o que é leve já passou.

```
POST /api/send
 │
 ├─ 1. método HTTP correto?                    → 405   (~0 ms)
 ├─ 2. credencial válida? (timing-safe)        → 401   (~0,01 ms, CPU)
 ├─ 3. cota disponível? (token bucket)         → 429   (~0,001 ms, memória)
 ├─ 4. corpo dentro do teto? (stream)          → 413   (curta a conexão)
 ├─ 5. JSON válido?                            → 400
 ├─ 6. invariantes de domínio? (VOs)           → 400   (CPU, ainda sem rede)
 ├─ 7. Idempotency-Key já vista?               → 202 replayed (memória)
 ├─ 8. slot de concorrência livre?             → 503 + Retry-After
 └─ 9. SMTP                                    → 202 | 502 | 422   (rede, ~40-800 ms)
```

Note onde está a linha de água: **nada toca a rede antes do passo 9**. Uma rajada
de requisições inválidas ou não autorizadas é absorvida em CPU pura, sem gastar
uma conexão SMTP nem um item da cota do Gmail.

## Vazão: os números honestos

### O que a borda da API aguarda

Os passos 1–7 são CPU e memória: hash SHA-256, aritmética de balde, `JSON.parse`
e construção de objetos. Ordem de grandeza de dezenas de microssegundos por
requisição. Rejeitar credencial inválida a **centenas ou milhares por segundo por
instância** é confortável, e a Vercel escala instâncias horizontalmente sob carga.

### O que o Gmail aguarda

Aqui está o teto real, e ele não é arquitetural:

| Limite | Conta Gmail gratuita | Google Workspace |
|---|---|---|
| Destinatários/dia | ~500 | ~2.000 |
| Destinatários por mensagem | ~100 | ~2.000 |
| Conexões SMTP simultâneas | poucas (dezenas) | poucas (dezenas) |

500/dia é **~0,006 e-mail/s sustentado**. Nenhuma arquitetura contorna isso: é
política do provedor, não latência de código.

> Os números da tabela abaixo são **estimativa analítica** (custo conhecido de
> TCP+TLS+EHLO+AUTH contra o Gmail somado ao caminho de código), **não medição
> deste deploy**. Meça no seu ambiente antes de dimensionar em cima deles.

| Cenário | Latência estimada por envio | Origem do custo |
|---|---|---|
| Cold start, primeira conexão | ~700–1.200 ms | validação de config + TCP + TLS + EHLO + AUTH |
| Instância aquecida, pool reusado | ~40–120 ms | só o `DATA` do SMTP |
| Rejeitado na autorização | < 1 ms | CPU, sem I/O |
| Replay de idempotência | < 1 ms | memória, sem I/O |

O pool SMTP é o que separa a primeira linha da segunda — é a otimização de maior
impacto do projeto, e vem de graça porque o container é cacheado por instância.

### Para chegar de fato a centenas de e-mails/s

O caminho já está preparado; nenhuma dessas etapas mexe no domínio:

1. **Trocar o adapter de entrega.** `SesMessageDispatcher` ou
   `ResendMessageDispatcher` implementando `MessageDispatcher`. SES começa em
   ~14 msg/s e o limite é elevável sob pedido. Uma linha no container.
2. **Desacoplar aceite de entrega.** `QueueMessageDispatcher` publica em QStash /
   SQS e responde `202` em poucos milissegundos; um worker consome e envia.
   A API deixa de ter a latência do provedor no caminho crítico.
3. **Tornar cota e idempotência globais.** Reimplementar `RateLimiter` e
   `IdempotencyStore` sobre Upstash Redis. Hoje ambos são por instância —
   documentado no código como limitação assumida, não como descuido.

## Decisões e seus custos

Cada linha é uma escolha consciente, com o preço explícito.

| Decisão | Por quê | Preço aceito |
|---|---|---|
| JS puro, sem framework HTTP | Uma dependência de produção (`nodemailer`). Menos superfície de ataque, menos cold start, zero build step | Sem tipos em tempo de compilação; compensado por VOs que validam em runtime e por 93 testes |
| Envio síncrono na requisição | Cliente sabe na hora se foi aceito; nenhuma infra extra para operar | Latência do provedor no caminho crítico. Mitigado por pool + semáforo; o passo 2 acima resolve quando for necessário |
| Cota/idempotência em memória | Zero I/O no caminho quente, zero dependência externa | Garantia por instância, não global. Documentado no código e substituível pela porta |
| Remetente vem da config | Um chamador com a credencial não pode se passar por outra pessoa | Um único remetente por deploy |
| `202`, nunca `200` | Aceite ≠ entrega. Honestidade no contrato | Integrador precisa entender a diferença — está no README |
| Testes só com runtime nativo | `node --test`: nenhuma dependência de teste, roda em 1,3 s | Sem relatório de cobertura pronto (`node --test --experimental-test-coverage` cobre) |
