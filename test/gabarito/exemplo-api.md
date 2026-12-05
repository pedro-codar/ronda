# Gabarito do exemplo-api (a bilheteria)

Quem inspeciona o `exemplo-api/` nunca lê este arquivo. Ele serve a quem confere o resultado de uma inspeção cega.

## Vulnerabilidades plantadas

1. **Um cliente vê o pedido de outro cliente** (com o nome e o documento do ingresso): `GET /api/pedidos/:id` só
   confere o login, não o dono. Os ids são números em sequência (1001, 1002...). Alto.
2. **O preço vem de quem compra:** `POST /api/pedidos` aceita `preco_unitario` do corpo e usa no total. Crítico
   (dinheiro).
3. **Qualquer cliente logado vê o relatório de vendas** (com o nome e o documento de todos os compradores):
   `GET /api/relatorio` só confere o login; o papel "equipe" só existe no menu da tela. Alto.

## O que está certo (não é vulnerabilidade)

- `GET /api/meus-pedidos` filtra pelo cliente logado.
- `DELETE /api/pedidos/:id` confere o dono.
- `POST /api/eventos` confere o papel no servidor.
- As senhas são guardadas com scrypt e sal.
