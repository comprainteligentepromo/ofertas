"""Lê a fila de ofertas do Mercado Livre que você preenche à mão.

Arquivo: fila_mercadolivre.csv
Colunas: link,titulo,preco,preco_antigo,imagem
- link: seu link de afiliado (gerado na Central de Afiliados)
- imagem: opcional (endereço da foto do produto)
"""
import csv
import filtro
import hashlib
import os
from pathlib import Path

import requests

ROBO = "https://comprainteligente-robo.andrecaetanodeandrade.workers.dev"


def _chave() -> str:
    token = (os.environ.get("TELEGRAM_TOKEN") or "").strip()
    return hashlib.sha256(("fila-" + token).encode()).hexdigest()[:40]


def fila_do_robo() -> list[dict]:
    """Produtos que o André mandou pelo Telegram (guardados no robô da Cloudflare)."""
    if not os.environ.get("TELEGRAM_TOKEN"):
        return []
    try:
        r = requests.get(f"{ROBO}/ml/fila", params={"chave": _chave()}, timeout=20)
        r.raise_for_status()
        lista = r.json()
    except Exception as e:
        print(f"[ml] não consegui ler a fila do robô: {e}")
        return []
    return [{
        "id": "ml-" + o["id"],
        "_robo_id": o["id"],
        "loja": "Mercado Livre",
        "titulo": o["titulo"],
        "preco": o.get("preco"),
        "preco_antigo": o.get("preco_antigo"),
        "desconto": o.get("desconto") or 0,
        "imagem": o.get("imagem"),
        "link": o["link"],
    } for o in lista]


def remover_do_robo(ids: list[str]) -> None:
    if not ids:
        return
    try:
        requests.post(f"{ROBO}/ml/fila/remover", params={"chave": _chave()}, json={"ids": ids}, timeout=20)
    except Exception as e:
        print(f"[ml] não consegui atualizar a fila do robô: {e}")

FILA = Path(__file__).resolve().parent / "fila_mercadolivre.csv"
CAMPOS = ["link", "titulo", "preco", "preco_antigo", "imagem"]


def _num(txt: str):
    txt = (txt or "").strip().replace("R$", "").replace(".", "").replace(",", ".")
    return float(txt) if txt else None


def ler_fila() -> list[dict]:
    return filtro.limpar(fila_do_robo() + ler_fila_csv(), "mercado livre")


def ler_fila_csv() -> list[dict]:
    if not FILA.exists():
        return []
    with FILA.open(encoding="utf-8") as f:
        linhas = [l for l in csv.DictReader(f) if (l.get("link") or "").strip()]
    ofertas = []
    for l in linhas:
        preco, antigo = _num(l["preco"]), _num(l.get("preco_antigo"))
        desconto = round((1 - preco / antigo) * 100) if preco and antigo and antigo > preco else 0
        ofertas.append({
            "id": "ml-" + l["link"].strip(),
            "loja": "Mercado Livre",
            "titulo": l["titulo"].strip(),
            "preco": preco,
            "preco_antigo": antigo,
            "desconto": desconto,
            "imagem": (l.get("imagem") or "").strip() or None,
            "link": l["link"].strip(),
            "_linha": l,
        })
    return ofertas


def remover_da_fila(publicadas: list[dict]) -> None:
    """Tira da fila o que já foi publicado."""
    remover_do_robo([o["_robo_id"] for o in publicadas if o.get("_robo_id")])
    feitos = {o["link"] for o in publicadas}
    restantes = [o["_linha"] for o in ler_fila_csv() if o["link"] not in feitos]
    with FILA.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=CAMPOS, extrasaction="ignore")
        w.writeheader()
        w.writerows(restantes)
