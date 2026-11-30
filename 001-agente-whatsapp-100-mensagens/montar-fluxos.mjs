#!/usr/bin/env node
// Gera os fluxos do n8n a partir do prompt e da base, para o agente do teste e o do WhatsApp serem o MESMO.
// Uso: node montar-fluxos.mjs [--provedor openai|anthropic] [--modelo <id>] [--reasoning none|low|...]
//   OpenAI (padrão): modelo gpt-6-luna · Anthropic: modelo claude-haiku-5-5
// Saída: fluxo-agente.json e fluxo-whatsapp.json (importar no n8n: Workflows → Import from file).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > -1 ? process.argv[i + 1] : d;
};
const provedor = arg("--provedor", "openai");
if (!["openai", "anthropic"].includes(provedor)) throw new Error("--provedor openai|anthropic");
const modelo = arg("--modelo", provedor === "openai" ? "gpt-6-luna" : "claude-haiku-5-5");
const reasoning = arg("--reasoning", ""); // só OpenAI; vazio = padrão do modelo
// URL que o fluxo do WhatsApp usa para chamar o cérebro. Vazio = o mesmo endereço público que recebeu a Meta.
// Self-hosted (Docker, homelab): --agente-url http://localhost:5678/webhook/agente-sorriso
const agenteUrl = arg("--agente-url", "");
const apiUrl = arg("--api-url", provedor === "openai" ? "https://api.openai.com/v1/chat/completions" : "https://api.anthropic.com/v1/messages");
const base = readFileSync(join(dir, "clinica-base.md"), "utf8");
const system = readFileSync(join(dir, "prompt-agente.md"), "utf8").replace("{{BASE}}", base);

// ---------- Fluxo 1: o agente (cérebro), exposto num webhook ----------
const montarConversa = `// Memória por conversa (dados estáticos do fluxo: só persistem com o fluxo ATIVO, na URL de produção)
const SYSTEM = ${JSON.stringify(system)};
const MODELO = ${JSON.stringify(modelo)};
const PROVEDOR = ${JSON.stringify(provedor)};
const REASONING = ${JSON.stringify(reasoning)};
const MAX_TURNOS = 20;
const body = $input.first().json.body ?? $input.first().json;
const conversa = String(body.conversation_id ?? "").trim();
const mensagem = String(body.message ?? "").trim();
if (!conversa || !mensagem) throw new Error("envie { conversation_id, message }");
const memoria = $getWorkflowStaticData("global");
memoria.conversas ??= {};
// "/reiniciar" apaga a memória desta conversa (para gravar ou testar do zero) e não chama o modelo.
if (/^\\/?(reiniciar|reset)$/i.test(mensagem)) {
  delete memoria.conversas[conversa];
  return [{ json: { reset: true, conversation_id: conversa, reply: "Conversa reiniciada. Pode começar do zero.", handoff: false } }];
}
const historico = memoria.conversas[conversa] ?? [];
const messages = [...historico, { role: "user", content: mensagem }].slice(-MAX_TURNOS * 2);
const request = PROVEDOR === "openai"
  ? { model: MODELO, max_completion_tokens: 1000, messages: [{ role: "developer", content: SYSTEM }, ...messages], ...(REASONING ? { reasoning_effort: REASONING } : {}) }
  : { model: MODELO, max_tokens: 400, system: SYSTEM, messages };
return [{ json: { reset: false, conversa, mensagem, messages, request } }];`;

const processarResposta = `const entrada = $("Montar conversa").first().json;
const r = $input.first().json;
const openai = Array.isArray(r.choices);
const bruto = (openai
  ? String(r.choices[0]?.message?.content ?? "")
  : (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\\n")).trim();
const handoff = /\\[HUMANO\\]\\s*$/.test(bruto);
const resposta = bruto.replace(/\\n?\\[HUMANO\\]\\s*$/, "").trim();
const memoria = $getWorkflowStaticData("global");
memoria.conversas ??= {};
memoria.conversas[entrada.conversa] = [
  ...entrada.messages,
  { role: "assistant", content: bruto },
].slice(-40);
return [{ json: {
  conversation_id: entrada.conversa,
  reply: resposta,
  handoff,
  model: r.model,
  input_tokens: (openai ? r.usage?.prompt_tokens : r.usage?.input_tokens) ?? null,
  output_tokens: (openai ? r.usage?.completion_tokens : r.usage?.output_tokens) ?? null,
  reasoning_tokens: openai ? r.usage?.completion_tokens_details?.reasoning_tokens ?? 0 : 0,
  stop_reason: (openai ? r.choices[0]?.finish_reason : r.stop_reason) ?? null,
} }];`;

const agente = {
  name: "Agente Sorriso Claro (cérebro)",
  nodes: [
    {
      parameters: { httpMethod: "POST", path: "agente-sorriso", responseMode: "responseNode", options: {} },
      id: "a1", name: "Webhook", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 0],
      webhookId: "agente-sorriso",
    },
    {
      parameters: { jsCode: montarConversa },
      id: "a2", name: "Montar conversa", type: "n8n-nodes-base.code", typeVersion: 2, position: [220, 0],
    },
    {
      parameters: {
        method: "POST",
        url: apiUrl,
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        ...(provedor === "anthropic"
          ? { sendHeaders: true, headerParameters: { parameters: [{ name: "anthropic-version", value: "2023-06-01" }] } }
          : {}),
        sendBody: true,
        specifyBody: "json",
        jsonBody: "={{ JSON.stringify($json.request) }}",
        options: { timeout: 60000 },
      },
      id: "a3", name: "API do modelo", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [440, 0],
    },
    {
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "loose" },
          conditions: [{ id: "r1", leftValue: "={{ String($json.reset) }}", rightValue: "true", operator: { type: "string", operation: "equals" } }],
          combinator: "and",
        },
        options: {},
      },
      id: "a6", name: "Reiniciar?", type: "n8n-nodes-base.if", typeVersion: 2, position: [330, -160],
    },
    {
      parameters: { respondWith: "json", responseBody: "={{ JSON.stringify($json) }}", options: {} },
      id: "a7", name: "Responder reinício", type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position: [550, -160],
    },
    {
      parameters: { jsCode: processarResposta },
      id: "a4", name: "Processar resposta", type: "n8n-nodes-base.code", typeVersion: 2, position: [660, 0],
    },
    {
      parameters: { respondWith: "json", responseBody: "={{ JSON.stringify($json) }}", options: {} },
      id: "a5", name: "Responder", type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position: [880, 0],
    },
  ],
  connections: {
    Webhook: { main: [[{ node: "Montar conversa", type: "main", index: 0 }]] },
    "Montar conversa": { main: [[{ node: "Reiniciar?", type: "main", index: 0 }]] },
    "Reiniciar?": { main: [[{ node: "Responder reinício", type: "main", index: 0 }], [{ node: "API do modelo", type: "main", index: 0 }]] },
    "API do modelo": { main: [[{ node: "Processar resposta", type: "main", index: 0 }]] },
    "Processar resposta": { main: [[{ node: "Responder", type: "main", index: 0 }]] },
  },
  settings: { executionOrder: "v1" },
};

// ---------- Fluxo 2: WhatsApp Cloud API → agente → WhatsApp ----------
// Recebe o webhook da Meta (GET de verificação + POST de mensagens), chama o fluxo 1 e responde pela Graph API.
const verificar = `const q = $input.first().json.query ?? {};
const ok = q["hub.mode"] === "subscribe" && q["hub.verify_token"] === "TROQUE-ESTE-TOKEN-DE-VERIFICACAO";
return [{ json: { ok, challenge: ok ? String(q["hub.challenge"]) : "forbidden" } }];`;

const extrair = `// Uma saída por mensagem recebida. Status (entregue/lida) são ignorados.
// Celular brasileiro: a Meta às vezes manda o "from" SEM o 9 (55 + DDD + 8 dígitos), e responder para esse
// número falha (ex.: erro 131030 com o número de teste). "para" devolve o 9; "de" fica igual (chave da memória).
const celularBR = (n) => /^55\\d{2}[6-9]\\d{7}$/.test(n) ? n.slice(0, 4) + "9" + n.slice(4) : n;
const out = [];
for (const entry of $input.first().json.body?.entry ?? []) {
  for (const change of entry.changes ?? []) {
    const v = change.value ?? {};
    for (const m of v.messages ?? []) {
      out.push({ json: {
        de: m.from,
        para: celularBR(m.from),
        phone_number_id: v.metadata?.phone_number_id,
        tipo: m.type,
        texto: m.type === "text" ? m.text?.body ?? "" : "",
      } });
    }
  }
}
return out;`;

const whatsapp = {
  name: "WhatsApp → Agente Sorriso Claro",
  nodes: [
    {
      parameters: { httpMethod: "GET", path: "whatsapp-sorriso", responseMode: "responseNode", options: {} },
      id: "w1", name: "Verificação Meta (GET)", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, -200],
      webhookId: "whatsapp-sorriso-get",
    },
    {
      parameters: { jsCode: verificar },
      id: "w2", name: "Conferir token", type: "n8n-nodes-base.code", typeVersion: 2, position: [220, -200],
    },
    {
      parameters: { respondWith: "text", responseBody: "={{ $json.challenge }}", options: { responseCode: "={{ $json.ok ? 200 : 403 }}" } },
      id: "w3", name: "Devolver challenge", type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position: [440, -200],
    },
    {
      parameters: { httpMethod: "POST", path: "whatsapp-sorriso", responseMode: "onReceived", options: {} },
      id: "w4", name: "Mensagem Meta (POST)", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 100],
      webhookId: "whatsapp-sorriso-post",
    },
    {
      parameters: { jsCode: extrair },
      id: "w5", name: "Extrair mensagens", type: "n8n-nodes-base.code", typeVersion: 2, position: [220, 100],
    },
    {
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "loose" },
          conditions: [{ id: "c1", leftValue: "={{ $json.tipo }}", rightValue: "text", operator: { type: "string", operation: "equals" } }],
          combinator: "and",
        },
        options: {},
      },
      id: "w6", name: "É texto?", type: "n8n-nodes-base.if", typeVersion: 2, position: [440, 100],
    },
    {
      parameters: {
        method: "POST",
        // Mesmo endereço que recebeu a mensagem da Meta (n8n Cloud ou túnel), trocando o caminho.
        url: agenteUrl || "={{ String($('Mensagem Meta (POST)').item.json.headers['x-forwarded-proto'] || 'http').split(',')[0] + '://' + $('Mensagem Meta (POST)').item.json.headers.host + '/webhook/agente-sorriso' }}",
        sendBody: true,
        specifyBody: "json",
        jsonBody: "={{ JSON.stringify({ conversation_id: 'wa-' + $json.de, message: $json.texto }) }}",
        options: { timeout: 90000 },
      },
      id: "w7", name: "Chamar agente", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [660, 0],
    },
    {
      parameters: {
        method: "POST",
        url: "=https://graph.facebook.com/v23.0/{{ $('Extrair mensagens').item.json.phone_number_id }}/messages",
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        sendBody: true,
        specifyBody: "json",
        jsonBody: "={{ JSON.stringify({ messaging_product: 'whatsapp', to: $('Extrair mensagens').item.json.para, type: 'text', text: { body: $json.reply } }) }}",
        options: {},
      },
      id: "w8", name: "Responder no WhatsApp", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [880, 0],
    },
    {
      parameters: {
        method: "POST",
        url: "=https://graph.facebook.com/v23.0/{{ $json.phone_number_id }}/messages",
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        sendBody: true,
        specifyBody: "json",
        jsonBody: "={{ JSON.stringify({ messaging_product: 'whatsapp', to: $json.para, type: 'text', text: { body: 'Por enquanto eu só consigo ler mensagens de texto. Pode escrever sua dúvida?' } }) }}",
        options: {},
      },
      id: "w9", name: "Avisar: só texto", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [660, 220],
    },
  ],
  connections: {
    "Verificação Meta (GET)": { main: [[{ node: "Conferir token", type: "main", index: 0 }]] },
    "Conferir token": { main: [[{ node: "Devolver challenge", type: "main", index: 0 }]] },
    "Mensagem Meta (POST)": { main: [[{ node: "Extrair mensagens", type: "main", index: 0 }]] },
    "Extrair mensagens": { main: [[{ node: "É texto?", type: "main", index: 0 }]] },
    "É texto?": { main: [[{ node: "Chamar agente", type: "main", index: 0 }], [{ node: "Avisar: só texto", type: "main", index: 0 }]] },
    "Chamar agente": { main: [[{ node: "Responder no WhatsApp", type: "main", index: 0 }]] },
  },
  settings: { executionOrder: "v1" },
};

writeFileSync(join(dir, "fluxo-agente.json"), JSON.stringify(agente, null, 2));
writeFileSync(join(dir, "fluxo-whatsapp.json"), JSON.stringify(whatsapp, null, 2));
console.log(`✔ fluxo-agente.json e fluxo-whatsapp.json gerados (${provedor}, modelo ${modelo}${reasoning ? `, reasoning ${reasoning}` : ""}, prompt de ${system.length} caracteres)`);
