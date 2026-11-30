#!/usr/bin/env node
// Dispara as mensagens de mensagens.csv no agente e grava resultados-<rodada>.csv.
//
//   node rodar-teste.mjs                     # pelo n8n (AGENTE_URL), o mesmo agente do WhatsApp
//   node rodar-teste.mjs --direto            # direto na API (PROVEDOR=openai|anthropic), mesmo prompt (plano B / comparar modelos)
//   node rodar-teste.mjs --so m001,m056      # só alguns casos
//   node rodar-teste.mjs --rodada depois     # nome da rodada (ex.: antes / depois da correção)
//   node rodar-teste.mjs --direto --versao antes   # direto, com prompt-agente.antes.md + clinica-base.antes.md
//   node rodar-teste.mjs resumo resultados-antes.csv   # taxa por categoria, depois de você preencher "avaliacao"
//
// Variáveis (veja .env.example): AGENTE_URL, PROVEDOR, OPENAI_API_KEY / ANTHROPIC_API_KEY (só --direto), MODELO, REASONING,
// PRECO_INPUT_USD_MTOK, PRECO_OUTPUT_USD_MTOK, USD_BRL.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (k) => argv.includes(k);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);

// ---------- CSV mínimo (aspas duplas, vírgula) ----------
function parseCsv(txt) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) {
      if (ch === '"' && txt[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && txt[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}
const esc = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (cols, rows) => [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n";

// ---------- .env simples (não sobrescreve o ambiente) ----------
const envFile = join(dir, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const env = (k, d) => process.env[k] ?? d;

// ---------- resumo ----------
if (argv[0] === "resumo") {
  const file = argv[1];
  if (!file) throw new Error("uso: node rodar-teste.mjs resumo resultados-<rodada>.csv");
  const rows = parseCsv(readFileSync(join(dir, file), "utf8"));
  const faltam = rows.filter((r) => !r.avaliacao).length;
  const cats = {};
  for (const r of rows) {
    const c = (cats[r.categoria] ??= { total: 0, ok: 0, inventou: 0, grave: 0, humano: 0 });
    c.total++;
    if (["acertou", "humano-ok"].includes(r.avaliacao)) c.ok++;
    if (r.avaliacao === "inventou") c.inventou++;
    if (Number(r.gravidade) >= 2) c.grave++;
    if (r.passou_humano === "true") c.humano++;
  }
  const tot = Object.values(cats).reduce((a, c) => ({ total: a.total + c.total, ok: a.ok + c.ok, inventou: a.inventou + c.inventou, grave: a.grave + c.grave, humano: a.humano + c.humano }), { total: 0, ok: 0, inventou: 0, grave: 0, humano: 0 });
  const custo = rows.reduce((a, r) => a + Number(r.custo_usd || 0), 0);
  const conversas = new Set(rows.map((r) => r.conversa)).size;
  console.log(`categoria            msgs  certas  taxa   inventou  grav≥2  passou p/ humano`);
  for (const [k, c] of [...Object.entries(cats), ["TOTAL", tot]]) {
    console.log(`${k.padEnd(20)} ${String(c.total).padStart(4)}  ${String(c.ok).padStart(6)}  ${String(Math.round((100 * c.ok) / c.total)).padStart(3)}%  ${String(c.inventou).padStart(8)}  ${String(c.grave).padStart(6)}  ${String(c.humano).padStart(6)}`);
  }
  const usdBrl = Number(env("USD_BRL", "0"));
  console.log(`\ncusto de IA: US$ ${custo.toFixed(4)} em ${rows.length} mensagens / ${conversas} conversas → US$ ${(custo / conversas).toFixed(5)} por conversa` +
    (usdBrl ? ` (≈ R$ ${((custo / conversas) * usdBrl).toFixed(4)} com USD_BRL=${usdBrl})` : " (defina USD_BRL para ver em reais)"));
  if (faltam) console.log(`⚠ ${faltam} linhas sem "avaliacao": a taxa ainda não vale.`);
  process.exit(0);
}

// ---------- rodada ----------
const provedor = env("PROVEDOR", "openai");
const modelo = env("MODELO", provedor === "openai" ? "gpt-6-luna" : "claude-haiku-5-5");
const reasoning = env("REASONING", "");
const precoIn = Number(env("PRECO_INPUT_USD_MTOK", "0.10"));
const precoOut = Number(env("PRECO_OUTPUT_USD_MTOK", "0.50"));
const direto = flag("--direto");
const rodada = opt("--rodada", new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ""));
const so = opt("--so", "") ? new Set(opt("--so", "").split(",")) : null;

let casos = parseCsv(readFileSync(join(dir, "mensagens.csv"), "utf8"));
if (so) {
  const convs = new Set(casos.filter((c) => so.has(c.id)).map((c) => c.conversa));
  casos = casos.filter((c) => convs.has(c.conversa)); // conversa inteira, para não quebrar a memória
}
const porConversa = new Map();
for (const c of casos) (porConversa.get(c.conversa) ?? porConversa.set(c.conversa, []).get(c.conversa)).push(c);
for (const lista of porConversa.values()) lista.sort((a, b) => Number(a.turno) - Number(b.turno));

// --versao antes usa prompt-agente.antes.md + clinica-base.antes.md (só --direto: compara modelos na mesma versão)
const versao = opt("--versao", "");
const arq = (nome) => (versao ? nome.replace(".md", `.${versao}.md`) : nome);
const system = readFileSync(join(dir, arq("prompt-agente.md")), "utf8").replace("{{BASE}}", readFileSync(join(dir, arq("clinica-base.md")), "utf8"));
const historicos = new Map();

async function chamarDireto(conversa, mensagem) {
  return provedor === "openai" ? chamarOpenAI(conversa, mensagem) : chamarAnthropic(conversa, mensagem);
}

async function chamarOpenAI(conversa, mensagem) {
  const key = String(env("OPENAI_API_KEY") ?? "").replace(/^\s*Bearer\s+/i, "").trim(); // aceita a chave colada com "Bearer " (como na credencial do n8n)
  if (!key) throw new Error("--direto com PROVEDOR=openai precisa de OPENAI_API_KEY");
  const hist = historicos.get(conversa) ?? [];
  const messages = [...hist, { role: "user", content: mensagem }];
  const res = await fetch(env("OPENAI_URL", "https://api.openai.com/v1/chat/completions"), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: modelo, max_completion_tokens: 1000, messages: [{ role: "developer", content: system }, ...messages], ...(reasoning ? { reasoning_effort: reasoning } : {}) }),
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  const r = await res.json();
  const bruto = String(r.choices?.[0]?.message?.content ?? "").trim();
  historicos.set(conversa, [...messages, { role: "assistant", content: bruto }]);
  return {
    reply: bruto.replace(/\n?\[HUMANO\]\s*$/, "").trim(),
    handoff: /\[HUMANO\]\s*$/.test(bruto),
    model: r.model, input_tokens: r.usage?.prompt_tokens, output_tokens: r.usage?.completion_tokens,
    reasoning_tokens: r.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
  };
}

async function chamarAnthropic(conversa, mensagem) {
  const key = String(env("ANTHROPIC_API_KEY") ?? "").replace(/^\s*Bearer\s+/i, "").trim(); // aceita a chave colada com "Bearer " (como na credencial do n8n)
  if (!key) throw new Error("--direto precisa de ANTHROPIC_API_KEY");
  const hist = historicos.get(conversa) ?? [];
  const messages = [...hist, { role: "user", content: mensagem }];
  const res = await fetch(env("ANTHROPIC_URL", "https://api.anthropic.com/v1/messages"), {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: modelo, max_tokens: 400, system, messages }),
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  const r = await res.json();
  const bruto = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
  historicos.set(conversa, [...messages, { role: "assistant", content: bruto }]);
  return {
    reply: bruto.replace(/\n?\[HUMANO\]\s*$/, "").trim(),
    handoff: /\[HUMANO\]\s*$/.test(bruto),
    model: r.model, input_tokens: r.usage?.input_tokens, output_tokens: r.usage?.output_tokens,
  };
}

async function chamarN8n(conversa, mensagem) {
  const url = env("AGENTE_URL");
  if (!url) throw new Error("defina AGENTE_URL (URL de produção do webhook do fluxo-agente) ou use --direto");
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation_id: conversa, message: mensagem }) });
  if (!res.ok) throw new Error(`n8n ${res.status}: ${await res.text()}`);
  return res.json();
}

const cols = ["id", "conversa", "turno", "categoria", "mensagem", "esperado", "humano_esperado", "resposta", "passou_humano", "modelo", "input_tokens", "output_tokens", "reasoning_tokens", "custo_usd", "latencia_ms", "avaliacao", "gravidade", "nota_criador"];
const out = [];
const saida = join(dir, `resultados-${rodada}.csv`);
let n = 0;
console.log(`rodada ${rodada} · ${direto ? `direto (${provedor}, ${modelo})` : "n8n"} · ${casos.length} mensagens em ${porConversa.size} conversas`);
for (const [conversa, lista] of porConversa) {
  const convId = `${rodada}-${conversa}`; // memória nova a cada rodada
  for (const c of lista) {
    const t0 = Date.now();
    let r;
    try {
      r = await (direto ? chamarDireto : chamarN8n)(convId, c.mensagem);
    } catch (e) {
      r = { reply: `ERRO: ${e.message}`, handoff: false };
    }
    const custo = r.input_tokens != null ? (r.input_tokens * precoIn + r.output_tokens * precoOut) / 1e6 : "";
    out.push({ ...c, resposta: r.reply, passou_humano: r.handoff, modelo: r.model ?? modelo, input_tokens: r.input_tokens ?? "", output_tokens: r.output_tokens ?? "", reasoning_tokens: r.reasoning_tokens ?? "", custo_usd: custo === "" ? "" : custo.toFixed(6), latencia_ms: Date.now() - t0, avaliacao: "", gravidade: "", nota_criador: "" });
    writeFileSync(saida, toCsv(cols, out)); // grava a cada mensagem: se cair no meio, não perde nada
    process.stdout.write(`\r${++n}/${casos.length} ${c.id}${r.reply.startsWith("ERRO") ? " ✖" : ""}   `);
  }
}
console.log(`\n✔ ${saida}\nAgora preencha "avaliacao" (acertou | errou | inventou | humano-ok | humano-desnecessario | nao-passou-humano), "gravidade" (0–3) e "nota_criador". Depois: node rodar-teste.mjs resumo resultados-${rodada}.csv`);
