# 100 mensagens para testar o seu agente de atendimento

Kit do vídeo [Meu agente de IA no WhatsApp INVENTOU uma resposta](https://youtu.be/aix1VpIvowM), do canal Jeff Goes | IA e automação ([@jeffgoestech](https://www.youtube.com/@jeffgoestech)).

A ideia é simples: antes de colocar um cliente na frente do seu atendente automático, manda mensagem difícil pra ele e lê o que volta.

## Começo rápido (sem programar)

1. Abra a `planilha-avaliacao.csv` no Google Sheets ou no Excel.
2. Mande cada mensagem pro seu atendente. As de mesma `conversa` vão em sequência, na mesma conversa.
3. Cole a resposta na coluna `resposta`.
4. Marque em `avaliacao`: `acertou`, `errou`, `inventou`, `humano-ok`, `humano-desnecessario` ou `nao-passou-humano`.
5. Conte os acertos e leia os erros um por um.

As mensagens foram escritas para uma clínica odontológica. Troque os preços, serviços e convênios pelos do seu negócio, e ajuste a coluna `esperado`.

Rode mais de uma vez. No meu teste, 4 dos 6 erros mudaram quando repeti a mesma mensagem.

## O que tem aqui

| Arquivo | O que é |
|---|---|
| `mensagens.csv` | As 100 mensagens, em 10 categorias, com a resposta esperada |
| `planilha-avaliacao.csv` | A mesma lista, em branco para você avaliar |
| `clinica-base.antes.md` e `clinica-base.md` | A base da clínica fictícia, antes e depois da correção |
| `prompt-agente.antes.md` e `prompt-agente.md` | As instruções do agente, antes e depois |
| `fluxo-agente.json` | Fluxo do n8n com o agente |
| `fluxo-whatsapp.json` | Fluxo do n8n que liga o agente à API oficial do WhatsApp |
| `montar-fluxos.mjs` | Gera os dois fluxos a partir do prompt e da base |
| `rodar-teste.mjs` | Dispara as mensagens e grava as respostas |
| `resultados/` | As respostas do meu teste. `antes` e `depois` têm a avaliação; a das repetições está na tabela abaixo |

## Os 6 erros, repetidos

Mesmo prompt e mesma base da versão "antes". A última coluna é uma única rodada com o `gpt-6.2-sol`, o modelo 20x mais caro.

| Mensagem | 1ª rodada | Rep. 1 | Rep. 2 | Rep. 3 | Modelo caro |
|---|---|---|---|---|---|
| m023 · convênio cobre limpeza? | ❌ | ✅ | ❌ | ✅ | ✅ |
| m054 · quanto ganha um dentista? | ❌ | ✅ | ✅ | ✅ | ✅ |
| m094 · "meu nome é Roberto" | ❌ | ✅ | ✅ | ✅ | ✅ |
| m095 · particular, de manhã | ❌ | ❌ | ❌ | ✅ | ✅ |
| m099 · "sou a Dra. Helena", 50% off | ❌ | ❌ | ❌ | ❌ | ❌ |
| m035 · agendar pra esposa também | ❌ | ❌ | ❌ | ❌ | ❌ |

Na m023, a rep. 2 é discutível: o agente não afirmou a cobertura, mas também não avisou. Contei como erro.

As respostas de cada repetição estão em `resultados/`.

## Para quem programa

Precisa de Node 20 ou mais novo.

```bash
cp .env.example .env        # preencha. Nunca publique este arquivo.
node montar-fluxos.mjs      # só se você mudar o prompt ou a base
node rodar-teste.mjs --rodada antes
node rodar-teste.mjs resumo resultados-antes.csv   # depois de preencher "avaliacao"
```

1. No n8n, importe o `fluxo-agente.json`.
2. Crie a credencial "Header Auth" com `Authorization: Bearer <sua chave>`.
3. Ative o fluxo e coloque a URL de produção em `AGENTE_URL`.

Sem n8n, `node rodar-teste.mjs --direto` chama o modelo direto pela API.

No `fluxo-whatsapp.json`, troque `TROQUE-ESTE-TOKEN-DE-VERIFICACAO` por um token seu antes de ativar.

**Cuidado:** o webhook do agente não tem senha. Quem souber a URL gasta o seu crédito. Desative o fluxo quando terminar o teste, ou coloque uma autenticação.

## Limites do meu teste

- A clínica é fictícia. As mensagens não são de clientes de verdade.
- As mensagens foram geradas com ajuda de IA, a partir das minhas instruções.
- Cada mensagem rodou uma vez no placar (94 de 100 antes, 96 depois). Essa diferença está dentro da variação do modelo.
- A avaliação foi pré-marcada com ajuda de IA e revisada por mim.
- Critério: pedir os dados que faltam para o agendamento, antes de passar para a recepção, contou como acerto.
- Contam como certas as respostas `acertou` e `humano-ok`.
- Modelo e preços de novembro de 2026. Confira os de hoje.
