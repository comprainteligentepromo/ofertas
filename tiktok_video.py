"""Vídeo para o TikTok Shop (produtos marcados na sacolinha), no mesmo visual dos Reels.
Uso: python tiktok_video.py  (lê a lista de produtos de um JSON passado por argumento)."""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

import reels
from arte import AMARELO, AZUL, BRANCO, fonte, gradiente

W, H = reels.W, reels.H


def capa(t1: str, t2: str, n: int) -> Image.Image:
    img = gradiente(W, H).convert("RGBA")
    reels._logo(img)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((W / 2 - 300, 420, W / 2 + 300, 510), 45, fill=AZUL)
    d.text((W / 2, 465), "ACHADOS DO TIKTOK SHOP", font=fonte("Bold", 36), fill=AMARELO, anchor="mm")
    d.text((W / 2, 720), t1, font=fonte("ExtraBold", 100), fill=BRANCO, anchor="mm")
    d.text((W / 2, 850), t2, font=fonte("ExtraBold", 60), fill=AMARELO, anchor="mm")
    d.text((W / 2, 1080), f"{n} achados com", font=fonte("SemiBold", 50), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1145), "milhares de vendas", font=fonte("SemiBold", 50), fill=BRANCO, anchor="mm")
    reels._brilho(d, 880, 620, 60); reels._brilho(d, 190, 980, 36); reels._brilho(d, 860, 1300, 28)
    return img.convert("RGB")


def item_base(o: dict, pos: int, total: int) -> Image.Image:
    img = gradiente(W, H).convert("RGBA")
    d = ImageDraw.Draw(img)
    if total > 1:
        d.rounded_rectangle((60, 90, 300, 170), 40, fill=AZUL)
        d.text((180, 130), f"{pos}/{total}", font=fonte("Bold", 40), fill=AMARELO, anchor="mm")
    if o.get("selo"):
        ft = fonte("Bold", 38); tw = d.textlength(o["selo"], font=ft)
        d.rounded_rectangle((W - 60 - tw - 60, 90, W - 60, 170), 40, fill=BRANCO)
        d.text((W - 60 - tw / 2 - 30, 130), o["selo"], font=ft, fill=AZUL, anchor="mm")
    d.rounded_rectangle((60, 250, W - 60, 1250), 60, fill=BRANCO)
    ftit = fonte("Bold", 56)
    y = 1330
    for linha in reels.arte.quebrar(o["titulo"], ftit, W - 140, 3):
        d.text((W / 2, y), linha, font=ftit, fill=BRANCO, anchor="ma"); y += 72
    d.rounded_rectangle((110, 1640, W - 110, 1770), 65, fill=AZUL)
    d.text((W / 2, 1683), "Toque na sacolinha", font=fonte("Bold", 44), fill=AMARELO, anchor="mm")
    d.text((W / 2, 1735), "preço e cupons atualizados lá", font=fonte("SemiBold", 34), fill=BRANCO, anchor="mm")
    return img.convert("RGB")


def fim() -> Image.Image:
    img = gradiente(W, H).convert("RGBA")
    reels._logo(img, 200)
    d = ImageDraw.Draw(img)
    d.text((W / 2, 560), "Gostou de algum?", font=fonte("ExtraBold", 96), fill=BRANCO, anchor="mm")
    d.rounded_rectangle((90, 680, W - 90, 860), 90, fill=BRANCO)
    d.text((W / 2, 745), "Toque na sacolinha", font=fonte("ExtraBold", 74), fill=AZUL, anchor="mm")
    d.text((W / 2, 815), "todos os produtos estão lá", font=fonte("SemiBold", 40), fill=AZUL, anchor="mm")
    d.text((W / 2, 1000), "Comenta qual você levaria", font=fonte("Bold", 50), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1300), "Siga pra ver achados", font=fonte("Bold", 52), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1370), "novos todo dia", font=fonte("Bold", 52), fill=BRANCO, anchor="mm")
    d.text((W / 2, 1800), "Links de afiliado. Preço e estoque podem mudar.", font=fonte("Medium", 30), fill=(255, 230, 225), anchor="mm")
    reels._brilho(d, 870, 420, 50); reels._brilho(d, 200, 1180, 32)
    return img.convert("RGB")


def gerar(t1, t2, itens, destino: Path):
    import subprocess, tempfile
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        quadros = [capa(t1, t2, len(itens))] * int(reels.T_CAPA * reels.FPS)
        for i, o in enumerate(itens, 1):
            base = item_base(o, i, len(itens)); foto = Image.open(o["foto"]).convert("RGB")
            k = int(reels.T_ITEM * reels.FPS)
            quadros += [reels.item_quadro(base, foto, j / k) for j in range(k)]
        quadros += [fim()] * int(reels.T_FIM * reels.FPS)
        reels.trilha(len(quadros) / reels.FPS, tmp / "t.wav")
        p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{W}x{H}", "-r", str(reels.FPS), "-i", "-", "-i", str(tmp / "t.wav"), "-c:v", "libx264",
            "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
            "-shortest", "-movflags", "+faststart", str(destino)], stdin=subprocess.PIPE)
        for q in quadros:
            p.stdin.write(q.tobytes())
        p.stdin.close()
        assert p.wait() == 0
    return destino


if __name__ == "__main__":
    cfg = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    for v in cfg:
        gerar(v["t1"], v["t2"], v["itens"], Path(v["saida"]))
        print("ok", v["saida"])


def gerar_um(o: dict, t1: str, t2: str, destino: Path) -> Path:
    """Vídeo de UM produto (contas novas do TikTok Shop só marcam 1 produto por vídeo), sem música."""
    import subprocess
    FPS = reels.FPS

    def capa1():
        img = gradiente(W, H).convert("RGBA"); reels._logo(img); d = ImageDraw.Draw(img)
        d.rounded_rectangle((W / 2 - 300, 420, W / 2 + 300, 510), 45, fill=AZUL)
        d.text((W / 2, 465), "ACHADO DO TIKTOK SHOP", font=fonte("Bold", 36), fill=AMARELO, anchor="mm")
        d.text((W / 2, 720), t1, font=fonte("ExtraBold", 92), fill=BRANCO, anchor="mm")
        d.text((W / 2, 850), t2, font=fonte("ExtraBold", 60), fill=AMARELO, anchor="mm")
        reels._brilho(d, 880, 620, 60); reels._brilho(d, 190, 980, 36)
        return img.convert("RGB")

    def fim1():
        img = gradiente(W, H).convert("RGBA"); reels._logo(img, 200); d = ImageDraw.Draw(img)
        d.rounded_rectangle((90, 600, W - 90, 800), 100, fill=BRANCO)
        d.text((W / 2, 670), "Toque na sacolinha", font=fonte("ExtraBold", 74), fill=AZUL, anchor="mm")
        d.text((W / 2, 745), "preço e cupons atualizados lá", font=fonte("SemiBold", 40), fill=AZUL, anchor="mm")
        d.text((W / 2, 1000), "Siga pra ver um achado", font=fonte("Bold", 52), fill=BRANCO, anchor="mm")
        d.text((W / 2, 1070), "novo todo dia", font=fonte("Bold", 52), fill=BRANCO, anchor="mm")
        d.text((W / 2, 1800), "Link de afiliado. Preço e estoque podem mudar.", font=fonte("Medium", 30), fill=(255, 230, 225), anchor="mm")
        return img.convert("RGB")

    q = [capa1()] * int(1.6 * FPS)
    base, foto = item_base(o, 1, 1), Image.open(o["foto"]).convert("RGB")
    n = int(6 * FPS)
    q += [reels.item_quadro(base, foto, j / n) for j in range(n)]
    q += [fim1()] * int(2.4 * FPS)
    p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                          "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24",
                          "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(destino)], stdin=subprocess.PIPE)
    for x in q:
        p.stdin.write(x.tobytes())
    p.stdin.close()
    assert p.wait() == 0
    return destino


def gerar_foco(o: dict, t1: str, t2: str, destino: Path, segundos: float = 9.0) -> Path:
    """Versão 'produto desde o 1º quadro': foto grande ocupando a tela, gancho em cima,
    chamada pra sacolinha embaixo. A capa (1º quadro) já mostra o produto."""
    import subprocess
    from PIL import ImageFilter, ImageOps
    FPS = reels.FPS
    foto = Image.open(o["foto"]).convert("RGB")
    fundo = ImageOps.fit(foto, (W // 4, H // 4)).filter(ImageFilter.GaussianBlur(6)).resize((W, H))
    fundo = Image.blend(fundo, Image.new("RGB", (W, H), (20, 12, 30)), 0.45)
    # camadas fixas: textos de cima e de baixo
    topo = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(topo)
    d.rounded_rectangle((50, 110, W - 50, 400), 50, fill=(255, 90, 31, 235))
    d.text((W / 2, 200), t1, font=fonte("ExtraBold", 78), fill=BRANCO, anchor="mm")
    d.text((W / 2, 300), t2, font=fonte("ExtraBold", 62), fill=AMARELO, anchor="mm")
    if o.get("selo"):
        ft = fonte("Bold", 40); tw = d.textlength(o["selo"], font=ft)
        d.rounded_rectangle((W / 2 - tw / 2 - 36, 430, W / 2 + tw / 2 + 36, 510), 40, fill=BRANCO)
        d.text((W / 2, 470), o["selo"], font=ft, fill=AZUL, anchor="mm")
    ftit = fonte("Bold", 50)
    linhas = reels.arte.quebrar(o["titulo"], ftit, W - 200, 2)
    y0 = 1350
    d.rounded_rectangle((80, y0 - 30, W - 80, y0 + 40 + 64 * len(linhas)), 40, fill=(27, 27, 58, 215))
    for i, l in enumerate(linhas):
        d.text((W / 2, y0 + 10 + 64 * i), l, font=ftit, fill=BRANCO, anchor="ma")
    d.rounded_rectangle((160, 1530, W - 160, 1640), 55, fill=AMARELO)
    d.text((W / 2, 1585), "Toque na sacolinha", font=fonte("ExtraBold", 52), fill=AZUL, anchor="mm")
    d.text((W / 2, 1690), "Link de afiliado. Preço e estoque podem mudar.", font=fonte("Medium", 28), fill=(255, 235, 230), anchor="mm")
    n = int(segundos * FPS)
    p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                          "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                          "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(destino)], stdin=subprocess.PIPE)
    for j in range(n):
        t = j / n
        esc = 1.0 + 0.10 * t                      # zoom lento contínuo
        f = ImageOps.contain(foto, (int(W * esc), int(820 * esc)), Image.LANCZOS)
        q = fundo.copy()
        q.paste(f, ((W - f.width) // 2, 520 + (800 - f.height) // 2))
        q = q.convert("RGBA"); q.alpha_composite(topo)
        p.stdin.write(q.convert("RGB").tobytes())
    p.stdin.close()
    assert p.wait() == 0
    return destino
