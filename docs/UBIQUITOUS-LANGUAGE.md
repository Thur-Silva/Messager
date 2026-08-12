# Linguagem Ubíqua

> Regra: **todo termo desta tabela aparece no código com exatamente este nome.**
> Se o negócio renomear um conceito, o código renomeia junto — no mesmo commit.
> Sinônimo não entra: `email`/`mensagem`/`envio` querendo dizer a mesma coisa é
> como ambiguidade vira bug.

## Contexto: Messaging (core)

O coração do sistema. Existe para transformar um pedido de envio em uma mensagem
válida e entregá-la a um provedor.

| Termo | Tipo | Significado |
|---|---|---|
| **OutboundMessage** | Aggregate Root | Uma mensagem pronta para entrega. Depois de construída, é *sempre* enviável. Tem identidade e ciclo de vida. |
| **MessageId** | Value Object | Identidade da mensagem, gerada por nós (não pelo provedor). É o que correlaciona log, resposta e header `X-Ivy-Message-Id` do e-mail entregue. |
| **Recipients** | Value Object | O conjunto `to`/`cc`/`bcc` como *uma coisa só* — porque as regras (deduplicação, teto total) valem sobre o conjunto, não sobre cada campo. |
| **Subject** | Value Object | O título. Texto de uma linha, sem CR/LF. |
| **MessageBody** | Value Object | O corpo completo: HTML, texto, ou os dois (partes alternativas). |
| **EmailAddress** | Value Object | Endereço sintaticamente válido e normalizado. |
| **Sender** | Value Object (`EmailAddress`) | Quem envia. **Definido pela configuração, nunca pela requisição.** |
| **DispatchReceipt** | Value Object | Comprovante de *aceite* do provedor: id da mensagem, aceitos, recusados. |
| **MessageStatus** | Enum | `PENDING` → `SENT` \| `FAILED`. Estados finais são finais. |
| **Dispatch** | Ação | Entregar a mensagem ao provedor. Não é "enviar para o destinatário" — veja *Aceite* abaixo. |

## Contexto: Access (supporting)

Existe só para responder "esse chamador pode usar a API agora?".

| Termo | Tipo | Significado |
|---|---|---|
| **ApiCredential** | Value Object | O segredo apresentado pelo chamador (o `HASH` da `.env`). |
| **CallerId** | Value Object (string) | Identidade **opaca** do chamador: `sha256(credencial + IP)` truncado. Aparece em todo log; não é reversível para o segredo. |
| **RateLimitDecision** | Value Object | Veredito de cota: permitido, quanto resta, quanto esperar. |
| **Cota (quota)** | Política | Vazão permitida por `CallerId`. |

## Distinções que evitam bug

Estas quatro confusões são a origem da maior parte dos defeitos em sistemas de
e-mail. Elas estão separadas de propósito, no código e aqui.

| Não confunda | com | Por quê importa |
|---|---|---|
| **Aceite** (`SENT`) | **Entrega** | O provedor aceitou a mensagem. Ela ainda pode voltar como bounce, cair em spam, ou ser recusada pelo servidor do destinatário. A API responde `202 Accepted`, nunca `200 OK`, exatamente por isso — prometer entrega seria mentir. |
| **Falha transiente** | **Falha permanente** | Transiente (timeout, `4xx` SMTP) → `502`, retentar resolve. Permanente (`EAUTH`, endereço recusado, `5xx`) → `422`, retentar só queima cota. |
| **Autenticação** | **Cota** | Credencial errada é `401` e não consome cota; credencial certa em excesso é `429`. Contar cota antes de autenticar permitiria a um estranho esgotar o balde de um cliente legítimo. |
| **Validação de invariante** | **Erro de transporte** | Invariante violada é `400` e nunca chega perto da rede. Erro de transporte é `5xx` e só acontece depois de a mensagem já ser válida. |

## Termos deliberadamente ausentes

- **Template / Campanha / Fila de marketing** — outro bounded context. Se
  entrarem aqui, este contexto perde o foco de "entregar *esta* mensagem".
- **Usuário / Conta** — não existe cadastro. Há uma credencial de serviço, e
  `CallerId` é derivado dela. Não modelamos gente.
- **Anexo (attachment)** — fora do escopo do incremento atual (veja o backlog).
  Quando entrar, entra como Value Object `Attachment` dentro de `MessageBody`.
