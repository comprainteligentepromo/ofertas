"""Bloqueio de produtos adultos / sex shop. Nenhum produto que case com
termos_bloqueados.txt é postado, mesmo que tenha o maior desconto."""
import re
import unicodedata
from pathlib import Path

ARQ = Path(__file__).with_name("termos_bloqueados.txt")


def normalizar(t: str) -> str:
    t = unicodedata.normalize("NFD", (t or "").lower())
    return "".join(c for c in t if unicodedata.category(c) != "Mn")


def _termos() -> list[str]:
    return [l.strip() for l in ARQ.read_text(encoding="utf-8").splitlines()
            if l.strip() and not l.startswith("#")]


_RE = re.compile("|".join(r"(?<![a-z0-9])" + re.escape(t) for t in _termos()))


def motivo(titulo: str) -> str | None:
    m = _RE.search(normalizar(titulo))
    return m.group(0) if m else None


def bloqueado(titulo: str) -> bool:
    return motivo(titulo) is not None


def limpar(ofertas: list[dict], onde: str = "") -> list[dict]:
    boas = []
    for o in ofertas:
        m = motivo(o.get("titulo", ""))
        if m:
            print(f"[filtro] bloqueado{(' em ' + onde) if onde else ''} ({m}): {o.get('titulo','')[:70]}")
        else:
            boas.append(o)
    return boas


def chave_titulo(titulo: str) -> str:
    """Identifica o mesmo produto vendido em anúncios diferentes (ids diferentes, título quase igual)."""
    palavras = re.findall(r"[a-z0-9]+", normalizar(titulo))
    return "t:" + " ".join(palavras[:6])


def ja_visto(o: dict, hist: dict) -> bool:
    return o.get("id") in hist or chave_titulo(o.get("titulo", "")) in hist
