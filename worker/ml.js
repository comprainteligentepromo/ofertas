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
  const r = await fetch(`${API}${caminho}`, { headers: { Authorization: `Bearer ${await token(env)}`, Accept: "application/json" } });
  const txt = await r.text();
  let j;
  try { j = JSON.parse(txt); } catch { throw new Error(`${caminho}: ${r.status} resposta não-JSON (limite ou bloqueio temporário)`); }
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
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { redirect: "manual", headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      "Accept-Language": "pt-BR,pt;q=0.9" } });
    const prox = r.headers.get("location");
    if (prox) { url = new URL(prox, url).toString(); final = url; continue; }
    html = (await r.text()).slice(0, 600000);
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
  if (!preco) { const m = html.match(/itemprop=["']price["'][^>]*content=["']([\d.]+)/i) || html.match(/content=["']([\d.]+)["'][^>]*itemprop=["']price["']/i); if (m) preco = Number(m[1]); }
  if (!preco) { const m = html.match(/"price"\s*:\s*([\d]+(?:\.\d{1,2})?)\s*,\s*"(?:currency_id|currencyId|priceCurrency)"/); if (m) preco = Number(m[1]); }
  // preço "De" visível na página (o valor riscado): aria-label="Antes: 1499 reais com 90 centavos"
  const rotulo = nome => {
    const m = html.match(new RegExp(`aria-label="${nome}:?\\s*R?\\$?\\s*([\\d.]+)\\s*reais(?:\\s*com\\s*(\\d{1,2})\\s*centavos)?`, "i"));
    return m ? Number(m[1].replace(/\./g, "")) + (m[2] ? Number(m[2]) / 100 : 0) : null;
  };
  const agora = rotulo("Agora") || (() => {   // 1º preço "N reais" da página que não seja o riscado
    const m = html.match(/aria-label="(?!Antes)[^"]{0,20}?([\d.]+)\s*reais(?:\s*com\s*(\d{1,2})\s*centavos)?"/i);
    return m ? Number(m[1].replace(/\./g, "")) + (m[2] ? Number(m[2]) / 100 : 0) : null;
  })();
  const antes = rotulo("Antes");
  if (agora && (!preco || Math.abs(agora - preco) / preco > 0.02)) preco = preco || agora;
  // preço "De": procura perto do código do produto na página
  let antigo = antes && preco && antes > preco && antes < preco * 6 ? antes : null, janelaInfo = "";
  if (id) {
    const pos = html.indexOf(id);
    if (pos >= 0) {
      const jan = html.slice(Math.max(0, pos - 3000), pos + 6000);
      const cands = [...jan.matchAll(/"(?:original_price|previous_price|price_before|regular_amount|list_price)"\s*:\s*\{?[^}0-9]{0,40}?([\d]+(?:\.\d+)?)/g)].map(m => Number(m[1]));
      antigo = antigo || cands.find(v => preco && v > preco && v < preco * 5) || null;
      janelaInfo = cands.slice(0, 6).join(",");
    }
  }
  return { id: id ? `MLB${id}` : null, titulo, preco, preco_antigo: antigo && antigo > preco ? antigo : null,
           desconto: antigo && preco && antigo > preco ? Math.round((1 - preco / antigo) * 100) : 0,
           imagem: meta("og:image"), final: final.slice(0, 80), tamanho_html: html.length, candidatos_de: janelaInfo };
}

// ------------------------------------------------------------------ sugestões diárias
// A busca por palavra (/sites/MLB/search) é bloqueada (403) para apps novos.
// Por isso usamos as listas oficiais de MAIS VENDIDOS por categoria e lemos o preço de cada um.
const CATEGORIAS = {
  MLB1000: "Eletrônicos", MLB1051: "Celulares", MLB1574: "Casa e Decoração", MLB1246: "Beleza",
  MLB1276: "Esportes e Fitness", MLB1132: "Brinquedos", MLB1648: "Informática", MLB5726: "Eletrodomésticos",
  MLB1430: "Moda", MLB263532: "Ferramentas", MLB1384: "Bebês", MLB1071: "Pets", MLB1144: "Games",
};

function contar(info, nome, ok, erro) {
  info.chamadas[nome] = info.chamadas[nome] || { ok: 0, erro: 0 };
  info.chamadas[nome][ok ? "ok" : "erro"]++;
  if (!ok && erro) info.erros.push(`${nome}: ${String(erro).replace(/^\/[^:]*: /, "").slice(0, 60)}`);
}

async function maisVendidos(env, info, cats) {
  const ids = [];
  for (const cat of cats) {
    try {
      const j = await mlGet(env, `/highlights/MLB/category/${cat}`);
      contar(info, "mais vendidos", true);
      for (const c of (j.content || []).slice(0, 20)) ids.push({ id: c.id, tipo: c.type, cat, pos: c.position });
    } catch (e) { contar(info, "mais vendidos", false, e.message); }
  }
  return ids;
}

async function lerItens(env, info, lista) {
  // a consulta de vários anúncios de uma vez foi desativada pelo Mercado Livre: lê um por um
  const out = [];
  for (const x of lista.slice(0, 8)) {
    try {
      const b = await mlGet(env, `/items/${x.id}`);
      contar(info, "anúncios", true);
      if (b.status && b.status !== "active") continue;
      out.push({ id: b.id, titulo: b.title, preco: Number(b.price), preco_antigo: b.original_price ? Number(b.original_price) : null,
        desconto: desconto(Number(b.price), b.original_price), link: b.permalink, cat: x.cat, pos: x.pos,
        imagem: (b.pictures && b.pictures[0] && b.pictures[0].secure_url) || (b.thumbnail || "").replace("http://", "https://"),
        frete_gratis: !!(b.shipping && b.shipping.free_shipping), novo: b.condition !== "used" });
    } catch (e) { contar(info, "anúncios", false, e.message); }
  }
  return out;
}

async function lerProdutos(env, info, lista) {
  // A API não libera preços de outros vendedores e as páginas bloqueiam leitura automática.
  // Então o robô manda só o nome e o link dos mais vendidos; o preço você confere no app.
  const out = [];
  for (const x of lista) {
    try {
      const p = await mlGet(env, `/products/${x.id}`);
      contar(info, "produtos", true);
      if (!p.name) continue;
      const w = p.buy_box_winner || {};
      const preco = w.price ? Number(w.price) : null, antigo = w.original_price ? Number(w.original_price) : null;
      out.push({ id: x.id, titulo: p.name, preco, preco_antigo: antigo, desconto: preco ? desconto(preco, antigo) : 0,
        link: p.permalink || `https://www.mercadolivre.com.br/p/${x.id}`, cat: x.cat, pos: x.pos, novo: true });
    } catch (e) { contar(info, "produtos", false, e.message); }
  }
  return out;
}

export async function sugestoesDoDia(env, quantidade = 10) {
  const info = { chamadas: {}, resultados: 0, comDesconto: 0, maior: 0, erros: [] };
  // o plano grátis da Cloudflare permite ~50 consultas por execução: 7 categorias por dia, em rodízio
  const cats = Object.keys(CATEGORIAS).sort(() => Math.random() - 0.5).slice(0, 6);
  const ids = await maisVendidos(env, info, cats);
  const itens = [];   // anúncios de terceiros: bloqueados pela API (403)
  const produtos = ids.filter(x => x.tipo !== "ITEM" && x.pos <= 2).slice(0, 12);
  const todos = [...await lerItens(env, info, itens), ...await lerProdutos(env, info, produtos)]
    .filter(o => o.titulo && (!o.preco || o.preco >= 15) && !bloqueado(o.titulo));
  info.resultados = todos.length;
  info.comDesconto = todos.filter(o => o.desconto > 0).length;
  info.maior = Math.max(0, ...todos.map(o => o.desconto));
  // não repetir na lista o que já foi sugerido nos últimos 7 dias
  const sugeridos = (await env.RESP.get("ml_sugeridos", "json")) || {};
  const corte = Date.now() - 7 * 86400000;
  for (const k of Object.keys(sugeridos)) if (sugeridos[k] < corte) delete sugeridos[k];
  const vistos = new Set();
  const unicos = todos.filter(o => !sugeridos[o.id]).filter(o => { const k = o.titulo.slice(0, 30).toLowerCase(); if (vistos.has(k)) return false; vistos.add(k); return true; });
  const pontos = o => o.desconto + (o.desconto >= 30 ? 20 : 0) + (o.frete_gratis ? 5 : 0);
  // 1) promoções de 20%+ (30%+ primeiro), no máximo 2 por categoria para variar
  const porCat = {};
  const promo = unicos.filter(o => o.desconto >= 20).sort((a, b) => pontos(b) - pontos(a))
    .filter(o => (porCat[o.cat] = (porCat[o.cat] || 0) + 1) <= 2).slice(0, quantidade);
  // 2) se faltar, completa com os mais vendidos da semana (mesmo sem desconto)
  const alta = unicos.filter(o => !promo.includes(o))
    .sort((a, b) => (a.pos - b.pos) || (b.desconto - a.desconto)).slice(0, quantidade - promo.length);
  // 3) termos mais buscados hoje (para você procurar no app)
  let termos = [];
  try {
    const t = await mlGet(env, "/trends/MLB");
    contar(info, "em alta", true);
    termos = (t || []).map(x => x.keyword).filter(k => k && !bloqueado(k) && !/minhas compras|meus pedidos|mercado pago/i.test(k)).slice(0, 8);
  } catch (e) { contar(info, "em alta", false, e.message); }
  for (const o of [...promo, ...alta]) o.categoria = CATEGORIAS[o.cat] || "";
  for (const o of [...promo, ...alta]) sugeridos[o.id] = Date.now();
  await env.RESP.put("ml_sugeridos", JSON.stringify(sugeridos));
  return { promo, alta, termos, info };
}

export function textoDiagnostico(info) {
  if (!info) return "";
  const ch = Object.entries(info.chamadas || {}).map(([k, v]) => `${k} ${v.ok} ok${v.erro ? `/${v.erro} erro` : ""}`).join(", ");
  const e = [...new Set(info.erros)].slice(0, 3);
  return `\n🔧 Diagnóstico: ${ch || "nenhuma consulta"}; ${info.resultados} produtos lidos, ${info.comDesconto} com desconto (maior: ${info.maior}%)` +
    (e.length ? `\nErros: ${e.join(" | ")}` : "");
}

function linhaPreco(o) {
  if (!o.preco) return "preço: confira no app";
  const desc = o.desconto ? ` (-${o.desconto}%)${o.desconto >= 30 ? " 🔥" : ""}` : "";
  return `R$ ${o.preco.toFixed(2).replace(".", ",")}${desc}${o.frete_gratis ? " · frete grátis" : ""}`;
}


export function textoSugestoes({ promo, alta, termos = [] }) {
  const hoje = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
  const l = [`🛒 Achados do Mercado Livre (${hoje})`, ""];
  let n = 0;
  const cat = o => o.categoria ? ` · ${o.categoria}` : "";
  if (promo.length) {
    l.push("💰 Promoções (20% ou mais):", "");
    for (const o of promo) l.push(`${++n}) ${o.titulo.slice(0, 70)}`, linhaPreco(o) + cat(o), o.link, "");
  } else {
    l.push("O Mercado Livre não libera os preços para o robô, então confira o desconto no app antes de gerar o link.", "");
  }
  if (alta.length) {
    l.push("📈 Mais vendidos agora:", "");
    for (const o of alta) l.push(`${++n}) ${o.titulo.slice(0, 70)}`, linhaPreco(o) + cat(o), o.link, "");
  }
  if (termos.length) {
    l.push("🔎 Mais buscados hoje (vale procurar no app):");
    l.push(termos.map(t => `• ${t}`).join("\n"), "");
  }
  l.push("👉 Gere o link de afiliado dos que você gostar e cole aqui (pode mandar todos de uma vez).");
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
// O plano grátis da Cloudflare permite ~50 consultas por execução e cada link gasta ~3 (redirecionamentos).
// Por isso leio até 6 links por vez; os outros ficam guardados e eu leio no minuto seguinte.
const POR_VEZ = 6;

export async function receberLinks(env, texto, jaSaoLinks = null) {
  const links = jaSaoLinks || [...new Set(texto.match(/(https?:\/\/)?(meli\.la\/\S+|(www\.)?mercadoli(vre|bre)\.com(\.br)?\/\S+|produto\.mercadolivre\.com\.br\/\S+)/gi) || [])];
  if (!links.length) return null;
  const agora = links.slice(0, POR_VEZ), depois = links.slice(POR_VEZ);
  if (depois.length) {
    const pend = (await env.RESP.get("ml_pendentes", "json")) || [];
    await env.RESP.put("ml_pendentes", JSON.stringify([...new Set([...pend, ...depois])].slice(0, 60)));
  }
  const ok = [], falhas = [], repetidos = [], bloqueados = [];
  let tamanho = 0;
  for (const bruto of agora) {
    const link = bruto.startsWith("http") ? bruto : `https://${bruto}`;
    try {
      // a API não libera anúncios de outros vendedores (403): vai direto na página do produto
      const pg = await lerPagina(link);
      const p = (pg.titulo && pg.preco) ? { ...pg, id: pg.id || ("link-" + link.slice(-12)) } : null;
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
  if (depois.length) l.push("", `⏳ Recebi mais ${depois.length} link(s): leio no próximo minuto e te aviso aqui.`);
  return l.join("\n");
}

// chamado a cada minuto: lê os links que ficaram para depois
export async function lerPendentes(env) {
  const pend = (await env.RESP.get("ml_pendentes", "json")) || [];
  if (!pend.length) return null;
  await env.RESP.put("ml_pendentes", JSON.stringify([]));
  return receberLinks(env, "", pend);
}
