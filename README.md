# Boca Socials Operations

Sistema interno da Boca Socials com duas áreas:

- **Approvals**: aprovação de conteúdo. Cada post passa por aprovação interna, depois vai para o cliente aprovar. Aprovados vão para o History depois de 7 dias ou quando marcados como "Added to Notion".
- **Client Tracker**: acompanhamento das entregas de cada cliente (content plan, scripts, shoot, designs, report, vídeos por semana, Metricool, próximos passos e atualizações).

Cada cliente tem um **Client Portal**: uma página só dele, aberta por link, onde vê e aprova os conteúdos.

## Como funciona

- Os dados (clientes, posts, aprovações, comentários e o tracker) ficam guardados no próprio Netlify.
- O time entra com uma senha única, definida no Netlify na variável `TEAM_PASSWORD`. Cada computador pede a senha uma vez.
- Cada cliente tem um link próprio (`/p/código`), que abre só a página dele.
- Os posts são links do Google Drive, Canva ou YouTube, mostrados dentro da página. Nada é enviado para o site. No Drive, o arquivo precisa estar como "Qualquer pessoa com o link".

## ChatGPT

O ChatGPT se conecta pelo endereço `https://<site>/.netlify/functions/mcp?key=<MCP_KEY>`, onde `MCP_KEY` é uma variável criada no Netlify. Com ele, o ChatGPT vê e faz tudo o que o painel faz: clientes, posts, etapas de aprovação, links dos clientes e o tracker.

## Como as mudanças são feitas

O código é alterado pelo Claude a pedido no chat. Cada mudança vai num branch separado, entra na versão principal (`main`) e o Netlify publica sozinho.
