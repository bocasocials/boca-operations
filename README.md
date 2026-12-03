# Boca Socials Operations

Sistema interno da Boca Socials com duas áreas:

- **Approvals**: aprovação de conteúdo. Cada post passa por aprovação interna, depois vai para o cliente aprovar. Aprovados vão para o History depois de 7 dias ou quando marcados como "Added to Notion".
- **Client Tracker**: acompanhamento das entregas de cada cliente (content plan, scripts, shoot, designs, report, vídeos por semana, Metricool, próximos passos e atualizações).

Cada cliente tem um **Client Portal**: uma página só dele, aberta por link, onde vê e aprova os conteúdos.

## Como está hoje

Protótipo visual. Os dados são de exemplo e ficam salvos só no navegador de quem abre. Os vídeos em `media/` são de exemplo, gerados por `tools/make_videos.py`.

## Próximos passos

1. Netlify publicando este repositório.
2. Firebase para login do time, banco de dados e arquivos.
3. Link secreto por cliente no Client Portal.
4. Vídeo do Google Drive tocando dentro da página; carrossel a partir de uma pasta do Drive.
5. Ligação com o Content Calendar de cada cliente no Notion.

## Como as mudanças são feitas

O código é alterado pelo Claude a pedido no chat. Cada mudança vai num branch separado, entra na versão principal (`main`) e o Netlify publica sozinho.
