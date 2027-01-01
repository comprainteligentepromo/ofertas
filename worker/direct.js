// Direct do Instagram: boas-vindas, perguntas prontas (Ice Breakers) e busca de produtos pela conversa.
// Regras da Meta: só respondemos quem mandou mensagem (janela de 24h); nunca iniciamos conversa.

const TELEGRAM = "https://t.me/comprainteligentepromo";
const VITRINE = "https://comprainteligentepromo.github.io/ofertas/";
const SAUDACAO = /^(oi+e?|ol[aá]|opa|eai|e a[ií]|hey|hello|bom dia|boa tarde|boa noite|tudo (bem|bom)|blz|beleza)[\s!?.,😊🙂👋]*$/i;
const OBRIGADO = /^(obrigad[oa]|obg|valeu|vlw|brigad[oa]|thanks|show|top|perfeito|[oó]timo|ok|okay|beleza)[\s!?.,😊🙂👍❤️]*$/i;
const NAO_E_BUSCA = /\b(parceria|publi|divulga[çc][aã]o|trabalh|vaga|curso|investimento|pix|sorteio)\b/i;

export const ICE_BREAKERS = [
  { question: "🔎 Estou procurando um produto", payload: "BUSCAR" },
  { question: "🔥 Quais as ofertas de hoje?", payload: "OFERTAS" },
  { question: "📲 Quero receber as ofertas no Telegram", payload: "TELEGRAM" },
];

const BOAS_VINDAS = "Oi! 😊 Aqui é o Compra Inteligente.\n\n" +
  "Está procurando algo específico? Me diga o nome do produto (ex.: \"air fryer 4 litros\" ou \"tênis de corrida\") " +
  "que eu busco na hora as melhores ofertas pra você.\n\n(As respostas são automáticas, 24h por dia.)";
const PEDIR_PRODUTO = "Perfeito! Me diga o nome do produto, de preferência com marca ou modelo (ex.: \"mixer walita 800w\"), que eu busco as melhores ofertas 😉";
const TEXTO_TELEGRAM = `Lá eu posto as ofertas na hora, o dia todo 🔥\n👉 ${TELEGRAM}\n\nNo grupo de pedidos dá pra pedir produtos também.`;

function textoOfertas(dados, bloqueado) {
  const lim = Date.now() - 36 * 3600 * 1000;
  const hoje = (dados.ofertas || []).filter(o => Date.parse(o.data) > lim && !bloqueado(o.titulo))
    .sort((a, b) => (b.desconto || 0) - (a.desconto || 0)).slice(0, 5);
  if (!hoje.length) return `As ofertas do dia ficam aqui, numeradas: ${VITRINE}`;
  const l = ["🔥 Algumas das melhores ofertas de hoje:"];
  for (const o of hoje) {
    const p = o.preco ? ` · R$ ${Number(o.preco).toFixed(2).replace(".", ",")}` : "";
    l.push(`\n#${o.numero} · ${o.titulo.slice(0, 60)}${p}${o.desconto ? ` (-${o.desconto}%)` : ""}\n${o.link}`);
  }
  l.push(`\nTodas aqui: ${VITRINE}\nLinks de afiliado. Preço e estoque podem mudar.`);
  return l.join("\n");
}

// ctx = { env, api, dados(), buscar(termo), textoBusca(termo, achados), limparBusca, textoQuero(ofertas), bloqueado, hash }
export async function tratarMensagem(ev, ctx) {
  const { env } = ctx;
  const de = ev.sender && String(ev.sender.id);
  const para = ev.recipient && String(ev.recipient.id);
  if (!de) return;
  const msg = ev.message || {};

  // eco: mensagem enviada pela nossa conta. Se não foi o robô (foi você respondendo à mão), o robô fica quieto 12h nessa conversa.
  if (msg.is_echo) {
    const cliente = para;
    const ultima = await env.RESP.get(`dm_bot:${cliente}`);
    if (msg.text && ultima !== (await ctx.hash(msg.text))) await env.RESP.put(`dm_pausa:${cliente}`, "1", { expirationTtl: 12 * 3600 });
    return;
  }
  if (de === String(env.IG_USER_ID)) return;
  if (msg.mid && (await env.RESP.get(`dm_mid:${msg.mid}`))) return;                 // já respondida
  if (msg.mid) await env.RESP.put(`dm_mid:${msg.mid}`, "1", { expirationTtl: 3 * 86400 });
  if (await env.RESP.get(`dm_pausa:${de}`)) return;

  const conhecido = await env.RESP.get(`dm_user:${de}`);
  await env.RESP.put(`dm_user:${de}`, "1", { expirationTtl: 180 * 86400 });
  const payload = (ev.postback && ev.postback.payload) || (msg.quick_reply && msg.quick_reply.payload) || "";
  const texto = (msg.text || "").trim();

  let resposta = null;
  if (payload === "BUSCAR") resposta = PEDIR_PRODUTO;
  else if (payload === "OFERTAS") resposta = textoOfertas(await ctx.dados(), ctx.bloqueado);
  else if (payload === "TELEGRAM") resposta = TEXTO_TELEGRAM;
  else if (msg.reply_to && msg.reply_to.story && msg.reply_to.story.id) {
    // resposta a um story de oferta: manda o link daquela oferta
    const dados = await ctx.dados();
    const ofertas = (dados.ofertas || []).filter(o => String(o.ig_id) === String(msg.reply_to.story.id));
    resposta = ofertas.length ? ctx.textoQuero(ofertas) : null;
  }
  if (resposta === null && !texto) {
    if (!conhecido) resposta = BOAS_VINDAS;        // figurinha, áudio, foto: só dá as boas-vindas na 1ª vez
  } else if (resposta === null) {
    if (SAUDACAO.test(texto)) resposta = conhecido ? PEDIR_PRODUTO : BOAS_VINDAS;
    else if (OBRIGADO.test(texto)) {
      if (!(await env.RESP.get(`dm_obg:${de}`))) {
        resposta = "De nada! 😊 Quando quiser, é só me mandar o nome de outro produto.";
        await env.RESP.put(`dm_obg:${de}`, "1", { expirationTtl: 86400 });
      }
    } else if (NAO_E_BUSCA.test(texto) || texto.length > 120) {
      // assunto que não é busca: deixa para você responder à mão
      if (!conhecido) resposta = "Oi! 😊 Recebi sua mensagem e vou responder assim que puder. " +
        "Se estiver procurando um produto, me diga o nome que eu busco as ofertas na hora.";
    } else {
      const termo = ctx.limparBusca(texto);
      if (termo.length < 3) resposta = PEDIR_PRODUTO;
      else {
        const chave = `dm_qtd:${de}:${new Date().toISOString().slice(0, 10)}`;
        const qtd = Number(await env.RESP.get(chave) || 0);
        if (qtd >= 10) resposta = `Por hoje já fiz bastante busca pra você 😅 Amanhã busco mais! Enquanto isso, as ofertas do dia estão aqui: ${VITRINE}`;
        else {
          await env.RESP.put(chave, String(qtd + 1), { expirationTtl: 2 * 86400 });
          let achados = null;
          try { achados = await ctx.buscar(termo); } catch (e) { console.log("dm busca", e.message); }
          resposta = achados === null
            ? "Tive um probleminha pra buscar agora 😕 Me manda de novo daqui a pouco?"
            : ctx.textoBusca(termo, achados) + "\n\nQuer buscar outra coisa? É só me mandar o nome 😉";
          if (!conhecido) resposta = "Oi! 😊 Aqui é o Compra Inteligente (respostas automáticas).\n\n" + resposta;
        }
      }
    }
  }
  if (!resposta) return;
  const txt = resposta.slice(0, 990);
  await env.RESP.put(`dm_bot:${de}`, await ctx.hash(txt), { expirationTtl: 86400 });
  await env.RESP.put(`dm_resp:${de}`, String(Date.now()), { expirationTtl: 86400 });
  await ctx.api(env, "POST", `${env.IG_USER_ID}/messages`, null, { recipient: { id: de }, message: { text: txt } });
}

// configura as perguntas prontas do direct (roda uma vez, pelo cron, e guarda o resultado)
export async function configurarIceBreakers(ctx) {
  const { env, api } = ctx;
  if (await env.RESP.get("ig_icebreakers_ok")) return null;
  const corpo = { platform: "instagram", ice_breakers: [{ locale: "default", call_to_actions: ICE_BREAKERS }] };
  const tentativas = [];
  try { await api(env, "POST", `${env.IG_USER_ID}/messenger_profile`, { platform: "instagram" }, corpo); tentativas.push("ok-ig"); }
  catch (e) {
    tentativas.push("ig: " + e.message.slice(0, 120));
    try {   // caminho antigo: pela Página do Facebook ligada ao Instagram
      const contas = (await api(env, "GET", "me/accounts", { fields: "id,access_token,instagram_business_account" })).data || [];
      const pg = contas.find(p => p.instagram_business_account && String(p.instagram_business_account.id) === String(env.IG_USER_ID)) || contas[0];
      if (!pg) throw new Error("nenhuma página encontrada");
      const r = await fetch(`https://graph.facebook.com/v22.0/${pg.id}/messenger_profile?platform=instagram&access_token=${pg.access_token}`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
      const j = await r.json();
      if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 150));
      tentativas.push("ok-pagina");
    } catch (e2) { tentativas.push("página: " + e2.message.slice(0, 150)); }
  }
  const ok = tentativas.some(t => t.startsWith("ok"));
  await env.RESP.put("ig_icebreakers_ok", ok ? "1" : "0", { expirationTtl: ok ? 365 * 86400 : 6 * 3600 });
  return (ok ? "✅ Perguntas prontas do direct do Instagram configuradas." : "⚠️ Não consegui configurar as perguntas prontas do direct:\n") +
    (ok ? "" : tentativas.join("\n"));
}

// Reserva: a cada 10 minutos lê as conversas recentes (caso o aviso da Meta não chegue,
// por exemplo com o app em modo de desenvolvimento) e responde o que ficou sem resposta.
export async function varrerConversas(ctx) {
  const { env, api } = ctx;
  let conversas = [];
  const campos = { platform: "instagram", fields: "messages.limit(2){id,from,message,created_time}", limit: 10 };
  try { conversas = (await api(env, "GET", `${env.IG_USER_ID}/conversations`, campos)).data || []; }
  catch (e) {
    try {
      const contas = (await api(env, "GET", "me/accounts", { fields: "id,instagram_business_account" })).data || [];
      const pg = contas.find(p => p.instagram_business_account && String(p.instagram_business_account.id) === String(env.IG_USER_ID));
      if (!pg) throw e;
      conversas = (await api(env, "GET", `${pg.id}/conversations`, campos)).data || [];
    } catch (e2) { console.log("conversas", e2.message.slice(0, 200)); return; }
  }
  const limite = Date.now() - 3 * 3600 * 1000;
  for (const c of conversas) {
    const ultima = ((c.messages && c.messages.data) || [])[0];
    if (!ultima || !ultima.from || String(ultima.from.id) === String(env.IG_USER_ID)) continue;
    if (Date.parse(ultima.created_time) < limite) continue;
    const resp = Number(await env.RESP.get(`dm_resp:${ultima.from.id}`) || 0);
    if (resp > Date.parse(ultima.created_time)) continue;          // já respondida pelo aviso instantâneo
    await tratarMensagem({ sender: { id: ultima.from.id }, recipient: { id: env.IG_USER_ID },
      message: { mid: ultima.id, text: ultima.message || "" } }, ctx);
  }
}
