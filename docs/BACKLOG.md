# Backlog do Produto

## Definition of Done

Um item só é "pronto" quando **todos** os pontos valem. Não há "pronto, só falta
testar" — isso é "em andamento".

- [ ] Critérios de aceite cobertos por teste automatizado que falha sem o código
- [ ] `npm test` verde (0 falhas, 0 skips)
- [ ] A regra de dependência continua válida (os dois `grep` de `ARCHITECTURE.md` retornam vazio)
- [ ] Termo novo do negócio registrado em `UBIQUITOUS-LANGUAGE.md` com o mesmo nome usado no código
- [ ] Nenhum segredo ou corpo de e-mail alcançável por log ou resposta de erro
- [ ] Variável de ambiente nova documentada em `.env.example` com default e propósito
- [ ] Commit descreve **o porquê** da decisão, não o diff
- [ ] Limitação assumida está escrita no código, junto do trecho que a causa

## Incremento 1 — entregue

Objetivo: um endpoint autenticado que envia e-mail em produção, com arquitetura
que sustente troca de provedor sem reescrita.

### US-01 — Enviar e-mail por API autenticada
> Como sistema integrador, quero enviar um e-mail via HTTP autenticado por
> credencial, para notificar pessoas sem embutir SMTP em cada aplicação.

- **Dado** uma requisição com credencial válida, destinatários, título e corpo
  **quando** chamo `POST /api/send`
  **então** recebo `202` com `messageId`, `status: SENT` e a lista de aceitos.
- **Dado** credencial ausente, malformada ou divergente
  **então** recebo `401` e **nenhum** e-mail é enviado.
- **Dado** um `from` na requisição
  **então** ele é ignorado — o remetente vem da configuração.

✅ `tests/application-send-message.test.js`, `tests/access-authorization.test.js`

### US-02 — Contrato de entrada tolerante, domínio rígido
> Como integrador, quero enviar `titulo`/`subject` ou `destinatarios`/`to` sem
> quebrar, porque meus sistemas legados usam vocabulários diferentes.

- **Dado** um payload em português **então** é aceito e traduzido.
- **Dado** `body` sem `html`/`text` **então** o tipo é inferido pelo conteúdo.
- **Dado** `html` e `text` explícitos **então** eles vencem o `body`.
- **Dado** destinatário repetido entre `to`/`cc`/`bcc` **então** recebe uma cópia só.

✅ `SendMessageCommand` (anticorrupção) + `Recipients` (deduplicação)

### US-03 — Rejeitar entrada inválida antes de gastar recurso
> Como operador, quero que requisição inválida custe CPU e não cota do Gmail.

- **Dado** título vazio, endereço inválido ou corpo ausente **então** `400` sem tocar a rede.
- **Dado** corpo acima do teto **então** `413`, cortando a conexão durante o stream.
- **Dado** `\r\n` em título ou endereço **então** `400` (header injection).

✅ `tests/domain-value-objects.test.js` — inclui bateria de header injection

### US-04 — Não enviar duas vezes o mesmo e-mail
> Como integrador com retry automático, quero retentar sem duplicar envio.

- **Dado** duas requisições com a mesma `Idempotency-Key` **então** um envio, a
  segunda responde `replayed: true`.
- **Dado** 25 requisições simultâneas com a mesma chave **então** exatamente um envio.
- **Dado** que o envio falhou **então** a chave é liberada e o retry realmente tenta.

✅ `tests/application-send-message.test.js` (bloco *idempotência*)

### US-05 — Degradar sob carga sem quebrar
> Como operador, quero que um pico vire fila e espera, não uma cascata de falhas.

- **Dado** mais requisições que a capacidade **então** o excedente espera em FIFO.
- **Dado** espera acima de `QUEUE_WAIT_MS` **então** `503` com `Retry-After`.
- **Dado** cota esgotada **então** `429` com `Retry-After`.
- **Dado** falha de rede no provedor **então** `502` (retentável); credencial SMTP
  recusada **então** `422` (retentar não resolve).

✅ `tests/infrastructure-concurrency.test.js`

### US-06 — Diagnosticar um envio depois do fato
> Como operador, quero, dado um e-mail recebido, achar a requisição que o gerou.

- **Dado** um envio **então** o log traz `requestId`, `callerId`, `messageId` e latência.
- **Dado** qualquer log **então** corpo, HTML e segredos aparecem como `***`.
- **Dado** um e-mail entregue **então** o header `X-Ivy-Message-Id` casa com o log.
- **Dado** `GET /api/health` **então** sei se a instância está de pé; com `?deep=1`
  e credencial, sei se o SMTP responde.

✅ `tests/infrastructure-concurrency.test.js` (bloco *JsonLogger*)

## Próximos incrementos — priorizados

Ordem por **risco removido por unidade de esforço**, não por preferência técnica.

| # | Item | Por que agora | Esforço |
|---|---|---|---|
| 1 | **Cota e idempotência no Upstash Redis** | Hoje a garantia é por instância. Com a Vercel escalando, o teto efetivo é `N × limite` e um retry pode cair em outra instância e duplicar o e-mail. É a única limitação que pode causar dano visível ao cliente | S — duas portas, dois adapters, uma linha no container |
| 2 | **Adapter SES ou Resend** | Remove o teto de 500/dia do Gmail, que é o limite real de negócio. A porta já existe | S |
| 3 | **Aceite assíncrono via fila (QStash/SQS)** | Tira a latência do provedor do caminho crítico. Só faz sentido depois do item 2 | M — exige worker e endpoint de consulta de status |
| 4 | **Webhook de bounce e complaint** | Sem isso não sabemos que um endereço não existe mais, e reputação de remetente cai silenciosamente | M — novo contexto `Deliverability` |
| 5 | **Anexos** | Demanda recorrente, mas muda `MessageBody` e o teto de payload. Vale esperar demanda concreta | M |
| 6 | **Credencial por cliente (múltiplas chaves)** | Hoje o `HASH` é único; revogar afeta todos. Só vale com mais de um consumidor | S |
| 7 | **Teste de carga (k6/autocannon)** | Substituir a estimativa analítica de `ARCHITECTURE.md` por medição real | S |

## Dívida técnica registrada

Registrada de propósito. Dívida escrita é decisão; dívida esquecida é defeito.

| Item | Impacto | Onde está | Quando pagar |
|---|---|---|---|
| Cota por instância | Teto global é `N × limite` | `token-bucket-rate-limiter.js` | Próximo incremento #1 |
| Idempotência por instância | Retry em outra instância pode duplicar | `in-memory-idempotency-store.js` | Próximo incremento #1 |
| Sem retry interno no envio | Falha transiente volta ao cliente | `send-message.js` | Depois de #3 (retry pertence ao worker, não à requisição) |
| Latência estimada, não medida | Dimensionamento sem base empírica | `ARCHITECTURE.md` | Próximo incremento #7 |
| Sem tipos estáticos | Erro de tipo aparece em runtime | projeto todo | Só se a equipe crescer; hoje VOs + testes cobrem |

## Riscos

| Risco | Probabilidade | Mitigação atual |
|---|---|---|
| Cota diária do Gmail estourar | **Alta** em qualquer volume real | Cota por chamador limita o dano; item #2 resolve de vez |
| Vazamento do `HASH` | Média | `CallerId` inclui IP (limita o dano); credencial nunca em log; rotação = trocar uma variável |
| Google bloquear a conta por padrão de spam | Média | Freio client-side (`rateDelta`/`rateLimit`); item #4 traz visibilidade |
| Cold start em pico de tráfego | Alta, impacto baixo | Container cacheado; primeira requisição paga ~1 s, as seguintes não |
