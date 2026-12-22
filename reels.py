"""Reel diário automático: vídeo 9:16 (~18s) com os achados do dia, sem preço.

Estrutura: capa (2,5s) → 5 produtos (3s cada, com zoom suave) → chamada final (2,5s).
Trilha sonora própria, gerada pelo código (sem direitos autorais).
"""
import math
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

import arte
from arte import AMARELO, AZUL, BRANCO, fonte, gradiente

W, H = 1080, 1920
FPS = 30
T_CAPA, T_ITEM, T_FIM = 2.5, 3.0, 2.8

TITULOS = {
    "natal": ("Presentes de Natal", "que estão bombando"),
    "tendencias": ("Em alta agora", "achados que todo mundo quer"),
    "ate50": ("Achadinhos", "baratinhos que valem a pena"),
}


# ------------------------------------------------------------------ quadros
def _brilho(d, cx, cy, r, cor=AMARELO):
    pts = []
    for i in range(8):
        rr = r if i % 2 == 0 else r * 0.32
        a = math.pi / 4 * i - math.pi / 2
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    d.polygon(pts, fill=cor)


def _logo(img, y=110):
    logo = Image.open(arte.RAIZ / "logo.png").convert("RGB").resize((110, 110))
    m = Image.new("L", (110, 110), 0)
    ImageDraw.Draw(m).ellipse((0, 0, 109, 109), fill=255)
    img.paste(logo, (W // 2 - 55, y), m)


def capa(tipo: str, selo: str | None, n: int) -> Image.Image:
    t1, t2 = TITULOS.get(tipo, TITULOS["ate50"])
    img = gradiente(W, H).convert("RGBA")
    _logo(img)
    d = ImageDraw.Draw(img)
    if selo:
        d.rounded_rectangle((W / 2 - 330, 420, W / 2 + 330, 510), 45, fill=AZUL)
        d.text((W / 2, 465), selo, font=fonte("Bold", 38), fill=AMARELO, anchor="mm")
    d.text((W / 2, 720), f"{n} {t1}" if tipo == "ate50" else t1, font=fonte("ExtraBold", 104), fill=BRANCO, anchor="mm")
    d.text((W / 2, 850), t2, font=fonte("ExtraBold", 62), fill=AMARELO, anchor="mm")
    d.text((W / 2, 1080), "Fica até o final", font=fonte("SemiBold", 50), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1145), "e comente QUERO", font=fonte("SemiBold", 50), fill=BRANCO, anchor="mm")
    _brilho(d, 880, 620, 60)
    _brilho(d, 190, 980, 36)
    _brilho(d, 860, 1300, 28)
    return img.convert("RGB")


def item_base(o: dict, numero: int, pos: int, total: int) -> tuple[Image.Image, Image.Image | None]:
    """Fundo do produto e a foto (separada, para o zoom)."""
    img = gradiente(W, H).convert("RGBA")
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((60, 90, 300, 170), 40, fill=AZUL)
    d.text((180, 130), f"{pos}/{total}", font=fonte("Bold", 40), fill=AMARELO, anchor="mm")
    tag = f"OFERTA #{numero}"
    ft = fonte("Bold", 40)
    tw = d.textlength(tag, font=ft)
    d.rounded_rectangle((W - 60 - tw - 60, 90, W - 60, 170), 40, fill=BRANCO)
    d.text((W - 60 - tw / 2 - 30, 130), tag, font=ft, fill=AZUL, anchor="mm")
    # cartão branco da foto
    sombra = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(sombra).rounded_rectangle((70, 270, W - 70, 1270), 60, fill=(60, 10, 20, 90))
    img.alpha_composite(sombra.filter(ImageFilter.GaussianBlur(24)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((60, 250, W - 60, 1250), 60, fill=BRANCO)
    # título
    ftit = fonte("Bold", 54)
    y = 1330
    for linha in arte.quebrar(o["titulo"], ftit, W - 140, 3):
        d.text((W / 2, y), linha, font=ftit, fill=BRANCO, anchor="ma")
        y += 70
    d.rounded_rectangle((110, 1640, W - 110, 1770), 65, fill=AZUL)
    d.text((W / 2, 1683), "Preço atualizado no link da bio", font=fonte("Bold", 40), fill=AMARELO, anchor="mm")
    d.text((W / 2, 1735), f"busque a oferta #{numero}", font=fonte("SemiBold", 34), fill=BRANCO, anchor="mm")
    foto = arte.baixar_imagem(o.get("imagem"))
    return img.convert("RGB"), foto


def item_quadro(base: Image.Image, foto: Image.Image | None, t: float) -> Image.Image:
    """t de 0 a 1: zoom suave na foto (efeito Ken Burns) e entrada com leve subida."""
    img = base.copy()
    if foto is None:
        return img
    area = (W - 200, 900)
    escala = 1.0 + 0.08 * t
    f = ImageOps.contain(foto, (int(area[0] * escala), int(area[1] * escala)), Image.LANCZOS)
    entrada = max(0.0, 1 - t * 6)  # sobe nos primeiros ~0,5s
    x = (W - f.width) // 2
    y = 250 + (1000 - f.height) // 2 + int(40 * entrada)
    # recorta o que passar do cartão
    caixa = (60, 250, W - 60, 1250)
    camada = Image.new("RGB", (caixa[2] - caixa[0], caixa[3] - caixa[1]), BRANCO)
    camada.paste(f, (x - caixa[0], y - caixa[1]))
    m = Image.new("L", camada.size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, camada.width - 1, camada.height - 1), 60, fill=255)
    img.paste(camada, caixa[:2], m)
    return img


def fim(numeros: list[int]) -> Image.Image:
    img = gradiente(W, H).convert("RGBA")
    _logo(img, 200)
    d = ImageDraw.Draw(img)
    d.text((W / 2, 560), "Gostou de algum?", font=fonte("ExtraBold", 96), fill=BRANCO, anchor="mm")
    d.rounded_rectangle((90, 680, W - 90, 860), 90, fill=BRANCO)
    d.text((W / 2, 745), "Comente QUERO", font=fonte("ExtraBold", 78), fill=AZUL, anchor="mm")
    d.text((W / 2, 815), "que o link chega no seu direct", font=fonte("SemiBold", 40), fill=AZUL, anchor="mm")
    d.text((W / 2, 980), "ou busque no link da bio:", font=fonte("SemiBold", 46), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1060), "  ".join(f"#{n}" for n in numeros), font=fonte("Bold", 54), fill=AMARELO, anchor="mm")
    d.text((W / 2, 1300), "Siga pra ver achados", font=fonte("Bold", 52), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1370), "novos todo dia", font=fonte("Bold", 52), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1800), "Links de afiliado. Preço e estoque podem mudar.", font=fonte("Medium", 30), fill=(255, 230, 225), anchor="mm")
    _brilho(d, 870, 420, 50)
    _brilho(d, 200, 1180, 32)
    return img.convert("RGB")


# ------------------------------------------------------------------ trilha
def trilha(segundos: float, destino: Path, bpm: int = 112) -> None:
    """Trilha alegre simples (pad + pluck + batida), gerada aqui: livre de direitos."""
    sr = 44100
    n = int(segundos * sr)
    t = np.arange(n) / sr
    som = np.zeros(n)
    batida = 60 / bpm
    acordes = [[60, 64, 67], [67, 71, 74], [69, 72, 76], [65, 69, 72]]  # C G Am F

    def freq(m):
        return 440 * 2 ** ((m - 69) / 12)

    compasso = batida * 4
    for i in range(int(segundos / compasso) + 1):
        ac = acordes[i % 4]
        ini = int(i * compasso * sr)
        fimc = min(n, int((i + 1) * compasso * sr))
        if ini >= n:
            break
        tt = t[ini:fimc] - t[ini]
        env = np.minimum(1, tt / 0.3) * np.exp(-tt * 0.3)
        for m in ac:
            som[ini:fimc] += 0.05 * env * np.sin(2 * np.pi * freq(m - 12) * tt)
        # pluck em colcheias, arpejando o acorde
        for k in range(8):
            p0 = ini + int(k * batida / 2 * sr)
            if p0 >= n:
                break
            dur = int(0.35 * sr)
            p1 = min(n, p0 + dur)
            tp = np.arange(p1 - p0) / sr
            nota = ac[[0, 1, 2, 1, 2, 0, 1, 2][k]] + 12
            onda = np.sin(2 * np.pi * freq(nota) * tp) + 0.3 * np.sin(4 * np.pi * freq(nota) * tp)
            som[p0:p1] += 0.07 * onda * np.exp(-tp * 9)
    # batida: bumbo nos tempos 1 e 3, palminha no 2 e 4, chimbal nas colcheias
    rng = np.random.default_rng(7)
    for b in range(int(segundos / batida) + 1):
        p0 = int(b * batida * sr)
        if p0 >= n:
            break
        if b % 2 == 0:
            tp = np.arange(min(int(0.25 * sr), n - p0)) / sr
            som[p0:p0 + len(tp)] += 0.35 * np.sin(2 * np.pi * (60 + 90 * np.exp(-tp * 30)) * tp) * np.exp(-tp * 12)
        else:
            L = min(int(0.12 * sr), n - p0)
            som[p0:p0 + L] += 0.08 * rng.standard_normal(L) * np.exp(-np.arange(L) / sr * 35)
        for h in (0, 0.5):
            q0 = int((b + h) * batida * sr)
            L = min(int(0.04 * sr), n - q0)
            if L > 0:
                som[q0:q0 + L] += 0.02 * rng.standard_normal(L) * np.exp(-np.arange(L) / sr * 120)
    # entrada/saída suaves e normalização
    fade = int(0.6 * sr)
    som[:fade] *= np.linspace(0, 1, fade)
    som[-fade:] *= np.linspace(1, 0, fade)
    som = som / (np.max(np.abs(som)) + 1e-9) * 0.8
    dados = (som * 32767).astype(np.int16)
    with wave.open(str(destino), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(dados.tobytes())


# ------------------------------------------------------------------ vídeo (produto desde o 1º quadro)
GANCHOS = {
    "natal": ("Presentes de Natal", "que estão bombando"),
    "tendencias": ("Em alta agora", "achados que todo mundo quer"),
    "ate50": ("Achadinhos", "baratinhos que valem a pena"),
}


def _quadro_fixo(o: dict, numero: int, pos: int, total: int, tipo: str, selo: str | None) -> Image.Image:
    """Camada transparente com os textos (por cima da foto)."""
    topo = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(topo)
    if pos == 1:   # o 1º produto já traz o tema do Reel: quem vê a capa sabe do que se trata
        t1, t2 = GANCHOS.get(tipo, GANCHOS["ate50"])
        d.rounded_rectangle((50, 110, W - 50, 400), 50, fill=(255, 90, 31, 235))
        d.text((W / 2, 200), t1, font=fonte("ExtraBold", 80), fill=BRANCO, anchor="mm")
        d.text((W / 2, 300), t2, font=fonte("ExtraBold", 56), fill=AMARELO, anchor="mm")
    else:
        d.rounded_rectangle((50, 140, 290, 220), 40, fill=AZUL)
        d.text((170, 180), f"{pos}/{total}", font=fonte("Bold", 40), fill=AMARELO, anchor="mm")
    tag = selo if (pos == 1 and selo) else f"OFERTA #{numero}"
    ft = fonte("Bold", 40); tw = d.textlength(tag, font=ft)
    yb = 430 if pos == 1 else 140
    d.rounded_rectangle((W / 2 - tw / 2 - 36, yb, W / 2 + tw / 2 + 36, yb + 80), 40, fill=BRANCO)
    d.text((W / 2, yb + 40), tag, font=ft, fill=AZUL, anchor="mm")
    ftit = fonte("Bold", 50)
    linhas = arte.quebrar(o["titulo"], ftit, W - 200, 2)
    y0 = 1350
    d.rounded_rectangle((80, y0 - 30, W - 80, y0 + 40 + 64 * len(linhas)), 40, fill=(27, 27, 58, 215))
    for i, l in enumerate(linhas):
        d.text((W / 2, y0 + 10 + 64 * i), l, font=ftit, fill=BRANCO, anchor="ma")
    d.rounded_rectangle((160, 1530, W - 160, 1640), 55, fill=AMARELO)
    d.text((W / 2, 1585), f"Link na bio: busque #{numero}", font=fonte("ExtraBold", 46), fill=AZUL, anchor="mm")
    d.text((W / 2, 1690), "Link de afiliado. Preço e estoque podem mudar.", font=fonte("Medium", 28), fill=(255, 235, 230), anchor="mm")
    return topo


def _foto(o: dict):
    url = o.get("imagem")
    f = arte.baixar_imagem(url)
    if f is None and url and "-O." in url:        # foto grande do Mercado Livre indisponível: usa a padrão
        f = arte.baixar_imagem(url.replace("-O.", "-P."))
    return f


def _fundo(foto: Image.Image | None) -> Image.Image:
    if foto is None:
        return gradiente(W, H)
    f = ImageOps.fit(foto, (W // 4, H // 4)).filter(ImageFilter.GaussianBlur(6)).resize((W, H))
    return Image.blend(f, Image.new("RGB", (W, H), (20, 12, 30)), 0.45)


def quadro_produto(fundo, foto, topo, t: float) -> Image.Image:
    q = fundo.copy()
    if foto is not None:
        esc = 1.0 + 0.10 * t
        f = ImageOps.contain(foto, (int(W * esc), int(820 * esc)), Image.LANCZOS)
        q.paste(f, ((W - f.width) // 2, 520 + (800 - f.height) // 2))
    q = q.convert("RGBA"); q.alpha_composite(topo)
    return q.convert("RGB")


def capa(tipo: str, selo: str | None, n: int, itens: list[dict] | None = None, numeros: list[int] | None = None) -> Image.Image:
    """Capa = 1º produto com o tema por cima (não mais uma tela só de texto)."""
    if not itens:
        return gradiente(W, H)
    foto = _foto(itens[0])
    return quadro_produto(_fundo(foto), foto, _quadro_fixo(itens[0], numeros[0], 1, n, tipo, selo), 0)


def fim_curto(numeros: list[int]) -> Image.Image:
    img = gradiente(W, H).convert("RGBA")
    _logo(img, 200)
    d = ImageDraw.Draw(img)
    d.text((W / 2, 560), "Gostou de algum?", font=fonte("ExtraBold", 96), fill=BRANCO, anchor="mm")
    d.rounded_rectangle((90, 680, W - 90, 860), 90, fill=BRANCO)
    d.text((W / 2, 745), "Link na bio", font=fonte("ExtraBold", 78), fill=AZUL, anchor="mm")
    d.text((W / 2, 815), "busque pelo número", font=fonte("SemiBold", 40), fill=AZUL, anchor="mm")
    d.text((W / 2, 1000), "  ".join(f"#{n}" for n in numeros), font=fonte("Bold", 54), fill=AMARELO, anchor="mm")
    d.text((W / 2, 1300), "Siga pra ver achados", font=fonte("Bold", 52), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1370), "novos todo dia", font=fonte("Bold", 52), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1800), "Links de afiliado. Preço e estoque podem mudar.", font=fonte("Medium", 30), fill=(255, 230, 225), anchor="mm")
    return img.convert("RGB")


def gerar(itens: list[dict], numeros: list[int], tipo: str, selo: str | None, destino: Path) -> Path:
    destino.parent.mkdir(parents=True, exist_ok=True)
    t_item, t_fim = 2.8, 2.0
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        total_q = int((t_item * len(itens) + t_fim) * FPS)
        trilha(total_q / FPS, tmp / "trilha.wav")
        proc = subprocess.Popen([
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
            "-i", str(tmp / "trilha.wav"),
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p",
            "-profile:v", "high", "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
            "-shortest", "-movflags", "+faststart", str(destino)], stdin=subprocess.PIPE)
        for i, (o, n) in enumerate(zip(itens, numeros), 1):
            foto = _foto(o)
            fundo, topo = _fundo(foto), _quadro_fixo(o, n, i, len(itens), tipo, selo)
            k = int(t_item * FPS)
            for j in range(k):
                proc.stdin.write(quadro_produto(fundo, foto, topo, j / k).tobytes())
        f = fim_curto(numeros).tobytes()
        for _ in range(int(t_fim * FPS)):
            proc.stdin.write(f)
        proc.stdin.close()
        if proc.wait() != 0:
            raise RuntimeError("ffmpeg falhou ao montar o Reel")
    return destino


def legenda(tipo: str, itens: list[dict], numeros: list[int]) -> str:
    t1, t2 = TITULOS.get(tipo, TITULOS["ate50"])
    linhas = [f"{t1} {t2} 🔥", ""]
    for o, n in zip(itens, numeros):
        linhas.append(f"#{n} · {o['titulo'][:60]}")
    linhas += ["", "💬 Comente QUERO que o link chega no seu direct",
               "👉 Ou toque no link da bio e busque o número",
               "🔔 Siga pra ver achados novos todo dia"]
    if tipo == "natal":
        import natal
        linhas += ["", natal.AVISO_ENTREGA]
    linhas += ["", "Links de afiliado. Preço e estoque podem mudar.", "",
               "#achadinhos #achadinhosshopee #reels #promoção #ofertas #compraInteligente"
               + {"natal": " #presentedenatal #amigosecreto", "tendencias": " #bobbiegoods #canetapuff"}.get(tipo, "")]
    return "\n".join(linhas)


def legenda_tiktok(tipo: str, itens: list[dict], numeros: list[int]) -> str:
    """Legenda para repostar no TikTok: lá o link na legenda não é clicável, então aponta para o perfil."""
    titulos = {"natal": "Presentes de Natal com desconto 🎄", "ate50": "Achadinhos baratinhos 💸",
               "tendencias": "Em alta e com desconto 🔥"}
    l = [titulos.get(tipo, "Achados com desconto 🔥"), ""]
    for n, o in zip(numeros, itens):
        l.append(f"#{n} · {o['titulo'][:45]}")
    l += ["", "Os links estão no perfil (vitrine e canal no Telegram), é só procurar pelo número.",
          "Links de afiliado. Preço e estoque podem mudar.", "",
          "#achadinhos #promoção #shopee #ofertas #compraInteligente"]
    return "\n".join(l)
