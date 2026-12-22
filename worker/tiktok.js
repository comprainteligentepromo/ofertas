// TikTok (somente leitura): seguidores, curtidas e números dos vídeos recentes, para o resumo das 22h.
// Permissões usadas: user.info.basic, user.info.stats, video.list. O robô não posta nem altera nada.
export const TT_REDIRECT = "https://comprainteligente-robo.andrecaetanodeandrade.workers.dev/tiktok/callback";
const ESCOPOS = "user.info.basic,user.info.stats,video.list";

export async function linkAutorizacao(env) {
  const state = crypto.randomUUID();
  await env.RESP.put("tt_state", state, { expirationTtl: 900 });
  const p = new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY.trim(), scope: ESCOPOS,
    response_type: "code", redirect_uri: TT_REDIRECT, state });
  return `https://www.tiktok.com/v2/auth/authorize/?${p}`;
}

async function pedirToken(env, campos) {
  const r = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY.trim(), client_secret: env.TIKTOK_CLIENT_SECRET.trim(), ...campos }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(j.error_description || j.error || `erro ${r.status}`);
  const dados = { access: j.access_token, refresh: j.refresh_token, expira: Date.now() + (j.expires_in - 300) * 1000, escopos: j.scope };
  await env.RESP.put("tt_tokens", JSON.stringify(dados));
  return dados;
}

export async function trocarCodigo(env, code, state) {
  const esperado = await env.RESP.get("tt_state");
  if (!state || state !== esperado) throw new Error("link de conexão expirado, abra de novo o /tiktok/conectar");
  return pedirToken(env, { code, grant_type: "authorization_code", redirect_uri: TT_REDIRECT });
}

async function token(env) {
  let t = await env.RESP.get("tt_tokens", "json");
  if (!t) throw new Error("TikTok ainda não conectado");
  if (Date.now() > t.expira) t = await pedirToken(env, { grant_type: "refresh_token", refresh_token: t.refresh });
  return t.access;
}

export async function resumo(env) {
  const h = { Authorization: `Bearer ${await token(env)}` };
  const u = await (await fetch("https://open.tiktokapis.com/v2/user/info/?fields=display_name,follower_count,likes_count,video_count", { headers: h })).json();
  const v = await (await fetch("https://open.tiktokapis.com/v2/video/list/?fields=id,title,create_time,view_count,like_count,comment_count,share_count", {
    method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify({ max_count: 10 }) })).json();
  if (u.error && u.error.code !== "ok") throw new Error("perfil: " + u.error.message);
  return {
    perfil: u.data && u.data.user,
    videos: ((v.data && v.data.videos) || []).map(x => ({ titulo: (x.title || "").slice(0, 60), criado: x.create_time,
      views: x.view_count, curtidas: x.like_count, comentarios: x.comment_count, compart: x.share_count })),
    erro_videos: v.error && v.error.code !== "ok" ? v.error.message : null,
  };
}
