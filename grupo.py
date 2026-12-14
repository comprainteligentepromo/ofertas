"""Configura o grupo de pedidos: confere o vínculo com o canal, fixa as boas-vindas e divulga no canal."""
import os

import requests

TOKEN = os.environ.get("TELEGRAM_TOKEN", "").strip()
CANAL = os.environ.get("TELEGRAM_CANAL", "").strip()
API = f"https://api.telegram.org/bot{TOKEN}"

BOAS_VINDAS = (
    "🛒 Bem-vindo ao Compra Inteligente | Pedidos!\n\n"
    "Aqui você pede e eu acho a promoção pra você.\n\n"
    "🔎 Como pedir: comece a mensagem com \"procuro\"\n"
    "• procuro air fryer mondial 4 litros\n"
    "• procuro fone jbl sem fio\n"
    "• procuro presente de natal até 100 reais\n\n"
    "Em até 1 minuto eu te respondo com as 3 melhores ofertas da Shopee, com nota, preço e link. "
    "(As respostas são automáticas, 24h por dia.)\n\n"
    "📌 Regras: respeito sempre, sem spam e sem divulgação de outros grupos.\n"
    "Links de afiliado. Confira preço, estoque e prazo de entrega na loja antes de comprar."
)

POST_CANAL = (
    "🔎 NOVIDADE: você pede, a gente acha!\n\n"
    "Procurando um produto específico? Toque em \"Comentar\" aqui embaixo e escreva "
    "\"procuro\" + o produto (ex.: \"procuro mixer walita\").\n\n"
    "Em até 1 minuto eu te respondo com as 3 melhores ofertas da Shopee. 🛒\n\n"
    "Também funciona no privado: é só me mandar o nome do produto."
)


def api(metodo, **dados):
    r = requests.post(f"{API}/{metodo}", data=dados, timeout=30)
    j = r.json()
    if not j.get("ok"):
        print(f"{metodo}: {j.get('description')}")
    return j.get("result")


def main():
    canal = api("getChat", chat_id=CANAL)
    grupo_id = canal and canal.get("linked_chat_id")
    print("canal tem grupo vinculado:", bool(grupo_id))
    if not grupo_id:
        return
    eu = api("getMe")
    membro = api("getChatMember", chat_id=grupo_id, user_id=eu["id"])
    status = membro and membro.get("status")
    print("bot no grupo:", status, "| pode fixar:", membro and membro.get("can_pin_messages"))
    if status != "administrator":
        print("ATENÇÃO: o bot precisa ser administrador do grupo")
        return
    if membro.get("can_pin_messages"):
        api("unpinAllChatMessages", chat_id=grupo_id)
    msg = api("sendMessage", chat_id=grupo_id, text=BOAS_VINDAS)
    if msg and membro.get("can_pin_messages"):
        api("pinChatMessage", chat_id=grupo_id, message_id=msg["message_id"], disable_notification="true")
        print("boas-vindas fixada")
    if os.environ.get("POSTAR_NO_CANAL", "1") == "1":
        post = api("sendMessage", chat_id=CANAL, text=POST_CANAL)
        print("post no canal:", bool(post))


if __name__ == "__main__":
    main()
