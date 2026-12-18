import { bloqueado } from "./filtro.js";
/**
 * Mercado Livre (semiautomático):
 *  - conexão com a API oficial (OAuth) — o André autoriza uma vez;
 *  - todo dia de manhã, manda no privado do André uma lista de achados com desconto;
 *  - o André gera os links de afiliado e cola de volta na conversa com o bot;
 *  - o bot reconhece cada produto, busca foto/preço e põe na fila que o bot Python publica.
 *
 * Segredos usados: ML_CLIENT_ID, ML_CLIENT_SECRET, TELEGRAM_TOKEN, TELEGRAM_ADMIN. KV: RESP.
 */

const API = "https://api.mercadolibre.com";
export const ML_REDIRECT = "https://comprainteligente-robo.andrecaetanodeandrade.workers.dev/ml/callback";
export const ML_REDIRECT_VITRINE = "https://comprainteligentepromo.github.io/ofertas/ml.html";

// Buscas usadas nas sugestões diárias (variadas, com foco em presentes no fim do ano)
const BUSCAS = [
  "air fryer", "fone bluetooth", "smartwatch", "caixa de som bluetooth", "garrafa termica",
  "kit maquiagem", "perfume", "jogo de panelas", "aspirador robo", "mochila", "tenis",
  "brinquedo infantil", "luminaria led", "cafeteira", "liquidificador", "kit ferramentas",
  "presente de natal", "jogo de cama", "secador de cabelo", "organizador",
];

// ------------------------------------------------------------------ tokens
async function salvarTokens(env, j) {
  const t = { access: j.access_token, refresh: j.refresh_token, expira: Date.now() + (j.expires_in - 120) * 1000 };
  await env.RESP.put("ml_tokens", JSON.stringify(t));
  return t;
}

export async function trocarCodigo(env, code, redirect = ML_REDIRECT) {
  const r = await fetch(`${API}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: env.ML_CLIENT_ID.trim(),
      client_secret: env.ML_CLIENT_SECRET.trim(), code, redirect_uri: redirect }),
  });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error(JSON.stringify(j).slice(0, 200));
  return salvarTokens(env, j);
}

async function token(env) {
  const t = JSON.parse((await env.RESP.get("ml_tokens")) || "null");
  if (!t) throw new Error("Mercado Livre não conectado");
  if (Date.now() < t.expira) return t.access;
  // o refresh token muda a cada uso: guardamos o novo
  const r = await fetch(`${API}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: env.ML_CLIENT_ID.trim(),
      client_secret: env.ML_CLIENT_SECRET.trim(), refresh_token: t.refresh }),
  });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error("renovação do token falhou: " + JSON.stringify(j).slice(0, 150));
  return (await salvarTokens(env, j)).access;
}

async function mlGet(env, caminho) {
  const r = await fetch(`${API}${caminho}`, { headers: { Authorization: `Bearer ${await token(env)}` } });
  const j = await r.json();
  if (!r.ok) throw new Error(`${caminho}: ${r.status} ${JSON.stringify(j).slice(0, 150)}`);
  return j;
}

export function linkAutorizacao(env, redirect = ML_REDIRECT) {
  return `https://auth.mercadolivre.com.br/authorization?response_type=code&client_id=${encodeURIComponent(env.ML_CLIENT_ID.trim())}&redirect_uri=${encodeURIComponent(redirect)}`;
}

// ------------------------------------------------------------------ produtos
function desconto(preco, antigo) {
  return antigo && antigo > preco ? Math.round((1 - preco / antigo) * 100) : 0;
}

export async function buscar(env, termo, limite = 30, info = null) {
  let j;
  try { j = await mlGet(env, `/sites/MLB/search?q=${encodeURIComponent(termo)}&limit=${limite}`); }
  catch (e) { if (info) info.erros.push(e.message.slice(0, 120)); throw e; }
  const lista = (j.results || []).map(r => ({
    id: r.id, titulo: r.title, preco: Number(r.price), preco_antigo: r.original_price ? Number(r.original_price) : null,
    desconto: desconto(Number(r.price), r.original_price), link: r.permalink,
    imagem: (r.thumbnail || "").replace(/-I\.(jpg|webp)$/, "-O.$1").replace("http://", "https://"),
    frete_gratis: !!(r.shipping && r.shipping.free_shipping), novo: r.condition === "new",
  }));
  // a busca às vezes não traz o preço "De": completa consultando os anúncios (até 20 por vez)
  const sem = lista.filter(o => !o.preco_antigo).slice(0, 20);
  if (sem.length) {
    try {
      const det = await mlGet(env, `/items?ids=${sem.map(o => o.id).join(",")}&attributes=id,price,original_price`);
      for (const d of det || []) {
        const b = d.body || {}, o = lista.find(x => x.id === b.id);
        if (o && b.original_price && b.original_price > (b.price || o.preco)) {
          o.preco = Number(b.price || o.preco); o.preco_antigo = Number(b.original_price);
          o.desconto = desconto(o.preco, o.preco_antigo);
        }
      }
    } catch (e) { if (info) info.erros.push("detalhes: " + e.message.slice(0, 100)); }
  }
  if (info) {
    info.buscas++; info.resultados += lista.length;
    info.comDesconto += lista.filter(o => o.desconto > 0).length;
    info.maior = Math.max(info.maior, ...lista.map(o => o.desconto), 0);
  }
  return lista;
}

export async function item(env, id) {
  const r = await mlGet(env, `/items/${id}`);
  const foto = (r.pictures && r.pictures[0] && (r.pictures[0].secure_url || r.pictures[0].url)) || r.thumbnail;
  return { id: r.id, titulo: r.title, preco: Number(r.price), preco_antigo: r.original_price ? Number(r.original_price) : null,
           desconto: desconto(Number(r.price), r.original_price), imagem: foto, link_produto: r.permalink };
}

/** Descobre o código do anúncio (MLB...) a partir de um link (de afiliado ou normal). */
export async function idDoLink(link) {
  const achar = t => { const m = String(t).match(/MLB-?(\d{6,})/i); return m ? `MLB${m[1]}` : null; };
  let id = achar(link);
  if (id) return id;
  let url = link.startsWith("http") ? link : `https://${link}`;
  for (let i = 0; i < 6; i++) {           // segue os redirecionamentos do link curto
    const r = await fetch(url, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0" } });
    const prox = r.headers.get("location");
    id = achar(prox || "");
    if (id) return id;
    if (!prox) {
      const html = await r.text();
      return achar(html);
    }
    url = new URL(prox, url).toString();
  }
  return null;
}

/** Sem a API: lê título, foto e preço da página pública do produto (tags de compartilhamento). */
export async function lerPagina(link) {
  let url = link.startsWith("http") ? link : `https://${link}`;
  let html = "", final = url;
  for (let i = 0; i < 6; i++) {
    const r = await fetch(url, { redirect: "manual", headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      "Accept-Language": "pt-BR,pt;q=0.9" } });
    const prox = r.headers.get("location");
    if (prox) { url = new URL(prox, url).toString(); final = url; continue; }
    html = await r.text();
    break;
  }
  const meta = nome => {
    const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${nome}["'][^>]+content=["']([^"']+)`, "i"))
          || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${nome}["']`, "i"));
    return m ? m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"') : null;
  };
  const num = v => v == null ? null : Number(String(v).replace(/[^\d.,]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", "."));
  let titulo = (meta("og:title") || (html.match(/<title>([^<]+)/) || [])[1] || "").replace(/\s*\|\s*Mercado Livre.*$/i, "").trim();
  const id = (final.match(/MLB-?(\d{6,})/i) || html.match(/MLB-?(\d{8,})/) || [])[1];
  // preço: o título de compartilhamento termina com " - R$ 49,90"
  let preco = null;
  const mt = titulo.match(/\s*-\s*R\$\s*([\d.]+(?:,\d{2})?)\s*$/);
  if (mt) { preco = num(mt[1]); titulo = titulo.slice(0, mt.index).trim(); }
  if (!preco) preco = num(meta("product:price:amount") || meta("og:price:amount"));
  // preço "De": procura perto do código do produto na página
  let antigo = null, janelaInfo = "";
  if (id) {
    const pos = html.indexOf(id);
    if (pos >= 0) {
      const jan = html.slice(Math.max(0, pos - 3000), pos + 6000);
      const cands = [...jan.matchAll(/"(?:original_price|previous_price|price_before|regular_amount|list_price)"\s*:\s*\{?[^}0-9]{0,40}?([\d]+(?:\.\d+)?)/g)].map(m => Number(m[1]));
      antigo = cands.find(v => preco && v > preco && v < preco * 5) || null;
      janelaInfo = cands.slice(0, 6).join(",");
    }
  }
  return { id: id ? `MLB${id}` : null, titulo, preco, preco_antigo: antigo && antigo > preco ? antigo : null,
           desconto: antigo && preco && antigo > preco ? Math.round((1 - preco / antigo) * 100) : 0,
           imagem: meta("og:image"), final: final.slice(0, 80), tamanho_html: html.length, candidatos_de: janelaInfo };
}

// ------------------------------------------------------------------ sugestões diárias
export async function sugestoesDoDia(env, quantidade = 10) {
  // 1) promoções: pelo menos 20% de desconto (as de 30%+ vêm primeiro)
  const termos = [...BUSCAS].sort(() => Math.random() - 0.5).slice(0, 14);
  const promo = [];
  const vistos = new Set();
  const info = { buscas: 0, resultados: 0, comDesconto: 0, maior: 0, erros: [] };
  const pontos = o => o.desconto + (o.desconto >= 30 ? 20 : 0) + (o.frete_gratis ? 5 : 0);
  for (const t of termos) {
    let lista = [];
    try { lista = await buscar(env, t, 30, info); } catch (e) { console.log("ml busca", t, e.message); continue; }
    const melhor = lista
      .filter(o => !bloqueado(o.titulo) && o.novo && o.desconto >= 20 && o.preco >= 15 && !vistos.has(o.id))
      .sort((a, b) => pontos(b) - pontos(a))[0];
    if (melhor) { vistos.add(melhor.id); promo.push(melhor); }
    if (promo.length >= quantidade) break;
  }
  promo.sort((a, b) => pontos(b) - pontos(a));
  // 2) poucas promoções? completa com os produtos mais buscados da semana
  const alta = [];
  let tendencias = [];
  if (promo.length < 5) {
    try { tendencias = await mlGet(env, "/trends/MLB"); } catch (e) { info.erros.push("tendências: " + e.message.slice(0, 100)); }
    for (const tr of (tendencias || []).slice(0, 20)) {
      const termo = tr.keyword || "";
      if (!termo || bloqueado(termo)) continue;
      let lista = [];
      try { lista = await buscar(env, termo, 10); } catch (e) { continue; }
      const o = lista.find(x => !bloqueado(x.titulo) && x.novo && x.preco >= 15 && !vistos.has(x.id));
      if (o) { vistos.add(o.id); alta.push({ ...o, busca: termo }); }
      if (promo.length + alta.length >= quantidade) break;
    }
  }
  info.tendencias = (tendencias || []).length;
  return { promo, alta, info };
}

function linhaPreco(o) {
  const desc = o.desconto ? ` (-${o.desconto}%)${o.desconto >= 30 ? " 🔥" : ""}` : "";
  return `R$ ${o.preco.toFixed(2).replace(".", ",")}${desc}${o.frete_gratis ? " · frete grátis" : ""}`;
}

export function textoDiagnostico(info) {
  if (!info) return "";
  const e = [...new Set(info.erros)].slice(0, 3);
  return `\n🔧 Diagnóstico: ${info.buscas} buscas ok, ${info.resultados} produtos vistos, ${info.comDesconto} com desconto (maior: ${info.maior}%)` +
    (info.tendencias !== undefined ? `, ${info.tendencias} termos em alta` : "") +
    (e.length ? `\nErros: ${e.join(" | ")}` : "");
}

export function textoSugestoes({ promo, alta }) {
  const hoje = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
  const l = [`🛒 Achados do Mercado Livre (${hoje})`, ""];
  let n = 0;
  if (promo.length) {
    l.push("💰 Promoções (20% ou mais):", "");
    for (const o of promo) { l.push(`${++n}) ${o.titulo.slice(0, 70)}`, linhaPreco(o), o.link, ""); }
  } else {
    l.push("Hoje não achei promoções fortes (20%+).", "");
  }
  if (alta.length) {
    l.push("📈 Mais buscados da semana:", "");
    for (const o of alta) { l.push(`${++n}) ${o.titulo.slice(0, 70)}`, `${linhaPreco(o)} · busca: "${o.busca}"`, o.link, ""); }
  }
  l.push("👉 Gere o link de afiliado dos que você gostar e cole aqui (pode mandar todos de uma vez).");
  l.push("Também vale mandar link de qualquer outro produto do Mercado Livre que você achar.");
  return l.join("\n");
}

// ------------------------------------------------------------------ fila (lida pelo bot Python)
export async function fila(env) {
  return JSON.parse((await env.RESP.get("ml_fila")) || "[]");
}

export async function adicionarNaFila(env, oferta) {
  const f = await fila(env);
  if (f.some(o => o.id === oferta.id)) return { tamanho: f.length, novo: false };
  f.push(oferta);
  await env.RESP.put("ml_fila", JSON.stringify(f.slice(-60)));
  return { tamanho: f.length, novo: true };
}

export async function removerDaFila(env, ids) {
  const f = (await fila(env)).filter(o => !ids.includes(o.id));
  await env.RESP.put("ml_fila", JSON.stringify(f));
  return f.length;
}

/** Trata a mensagem do André com links de afiliado. Retorna o texto de resposta. */
export async function receberLinks(env, texto) {
  const links = [...new Set(texto.match(/(https?:\/\/)?(meli\.la\/\S+|(www\.)?mercadoli(vre|bre)\.com(\.br)?\/\S+|produto\.mercadolivre\.com\.br\/\S+)/gi) || [])];
  if (!links.length) return null;
  const ok = [], falhas = [], repetidos = [], bloqueados = [];
  let tamanho = 0;
  for (const bruto of links.slice(0, 15)) {
    const link = bruto.startsWith("http") ? bruto : `https://${bruto}`;
    try {
      let p = null;
      try {
        const id = await idDoLink(link);
        if (id) p = await item(env, id);
      } catch (e) { console.log("ml api", e.message); }
      if (!p) {   // sem API (ou API falhou): lê a página do produto
        const pg = await lerPagina(link);
        if (pg.titulo && pg.preco) p = { ...pg, id: pg.id || ("link-" + link.slice(-12)) };
      }
      if (!p) { falhas.push(link); continue; }
      if (bloqueado(p.titulo)) { bloqueados.push(p.titulo.slice(0, 55)); continue; }
      const r = await adicionarNaFila(env, { ...p, link, loja: "Mercado Livre", adicionado: new Date().toISOString() });
      tamanho = r.tamanho;
      if (!r.novo) { repetidos.push(p.titulo.slice(0, 55)); continue; }
      ok.push(`✅ ${p.titulo.slice(0, 55)} · R$ ${p.preco.toFixed(2).replace(".", ",")}${p.desconto ? ` (-${p.desconto}%)` : ""}`);
    } catch (e) {
      console.log("ml link", e.message);
      falhas.push(link);
    }
  }
  const l = [];
  if (ok.length) l.push(`Coloquei ${ok.length} na fila de publicação:`, ...ok);
  if (repetidos.length) l.push("", `ℹ️ Já estava(m) na fila: ${repetidos.join("; ")}`);
  if (ok.length || repetidos.length) l.push("", `📦 Fila do Mercado Livre: ${tamanho} produto(s). Vou publicando ao longo do dia.`);
  if (bloqueados.length) l.push("", `🚫 Não posso divulgar (produto adulto): ${bloqueados.join("; ")}`);
  if (falhas.length) l.push("", `⚠️ Não consegui ler ${falhas.length} link(s):`, ...falhas,
    "Se for link de afiliado, confira se abre o produto certo e me mande de novo.");
  return l.join("\n");
}
