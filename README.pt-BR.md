# Tray Google Reviews

[English](README.md) | **Português (Brasil)**

Mostre as avaliações do Perfil da Empresa no Google em uma loja [Tray](https://www.tray.com.br/), usando Cloudflare Worker, Workers KV e um snippet no tema. Feito e usado em um tema Tray da DevRocket.

> Projeto independente para estudo. Sem vínculo ou endosso do Google, Tray, DevRocket ou Cloudflare. O tema em si não está incluído.

![Demonstração com dados fictícios](docs/preview.png)

## Como funciona

```
API do Perfil da Empresa  --(cron, a cada 4h)-->  Cloudflare Worker  -->  KV
                                                        |
                                          Loja Tray  <-- GET /reviews (JSON)
```

As credenciais ficam no Worker. A loja recebe apenas os dados das avaliações.

## Recursos

- Sincronização agendada, com paginação e remoção de duplicadas
- Carrossel com nota média, fotos, vídeos, resposta do proprietário e modal "Leia mais"
- Filtros por nota, texto, mídia e palavras; quatro ordenações
- Aba no painel com cores e preview em tempo real

## Estrutura

| Caminho | O que é |
|---|---|
| `worker/src/index.js` | Cloudflare Worker |
| `worker/wrangler.toml` | Configuração do Worker, KV e cron |
| `worker/.dev.vars.example` | Nomes das variáveis com valores falsos |
| `theme/elements/snippets/google-reviews.html` | Carrossel da loja |
| `theme/home-include.html` | Chamada do snippet na home |
| `theme/admin/settings-tab.html` | Aba do painel |
| `theme/admin/settings-preview.js` | Preview em tempo real |
| `demo/index.html` | Demonstração local com dados fictícios |

## Instalação

### 1. Google

1. É preciso um Perfil da Empresa verificado, ativo há mais de 60 dias, com site.
2. Crie um projeto no Google Cloud e [solicite acesso à Business Profile API](https://developers.google.com/my-business/content/prereqs). Cota de 0 QPM significa não aprovado; 300 QPM significa aprovado.
3. Ative a **Google My Business API** e a **My Business Account Management API**.
4. Crie um cliente OAuth e gere um refresh token com o escopo `https://www.googleapis.com/auth/business.manage` (o [OAuth Playground](https://developers.google.com/oauthplayground) serve, usando o seu cliente). Se a tela de consentimento ficar em "Teste", o refresh token expira em 7 dias.
5. Obtenha o ID do local (e, de preferência, o ID da conta).

### 2. Cloudflare

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create GOOGLE     # cole o id no wrangler.toml

npx wrangler secret put GMB_CLIENT_ID
npx wrangler secret put GMB_CLIENT_SECRET
npx wrangler secret put GMB_REFRESH_TOKEN
npx wrangler secret put GMB_LOCATION_ID
npx wrangler secret put GMB_ACCOUNT_ID      # opcional
npx wrangler secret put ADMIN_TOKEN         # texto longo e aleatório

npx wrangler deploy
```

Primeira sincronização (depois o cron cuida disso):

```bash
curl -H "Authorization: Bearer SEU_ADMIN_TOKEN" https://your-worker.your-subdomain.workers.dev/sync-reviews
```

### 3. Tema Tray

Faça backup do tema antes. Seletores e nomes de arquivos mudam de um tema para outro.

1. Crie `elements/snippets/google-reviews.html` com o arquivo deste repositório.
2. Cole o conteúdo de `theme/home-include.html` no template da home.
3. Na página de configurações do tema, adicione o item de menu e o `settings-tab.html` na **mesma posição** (as abas são ligadas pelo índice).
4. Adicione o método de `settings-preview.js` ao script do painel e chame no `init()`, antes da função de salvar.
5. Informe a URL do seu Worker terminando em `/reviews`, ative a seção e salve. Ligue as opções visuais desejadas: elas ficam desligadas até serem salvas.

O snippet espera que o tema carregue o `Swiper`. A aba do painel depende das classes do tema (`tab-show`, `check-drag`, `colorpicker-theme`) e de jQuery.

## API

| Rota | Acesso | Descrição |
|---|---|---|
| `GET /reviews` | público | Avaliações filtradas, lidas do KV |
| `GET /sync-reviews` | token | Sincroniza agora |
| `GET /raw-reviews` | token | Resposta bruta do Google |
| `GET /reviews-kv-log` | token | Mostra o que está gravado |
| `GET /reviews-ultima-semana` | token | Resumo dos últimos 7 dias |
| `GET /reviews-3-meses` | token | Resumo dos últimos 3 meses |

Parâmetros de `/reviews`:

| Parâmetro | Valores | Padrão |
|---|---|---|
| `min_rating` | 1 a 5 | 1 |
| `only_text` | 0, 1 | 1 |
| `only_photos` | 0, 1, none | 0 |
| `sort` | recent, rating, photos_first, random | recent |
| `limit` | número, 0 = todas | 0 |
| `exclude` | palavras separadas por vírgula | vazio |
| `nocache` | 1 | desligado |

## Antes de usar em produção

- Leia as [políticas da Business Profile API](https://developers.google.com/my-business/content/policies). O conteúdo pode ser armazenado por no máximo 30 dias (o Worker já define essa expiração) e não deve ser manipulado nem agregado.
- Filtrar por nota ou palavras pode induzir o consumidor ao erro e contrariar políticas do Google e o Código de Defesa do Consumidor. Os padrões aqui mostram todas as notas; avaliações sem texto são ocultadas por `only_text`.
- O selo azul opcional é desenhado por este projeto. Não é uma verificação do Google.
- Avaliações contêm dados pessoais (nomes e fotos). Considere a LGPD e não publique dados reais no repositório.
- O CORS está aberto (`*`). Se preferir, restrinja ao domínio da loja.

## Autor

Feito por [Otávio Dario](https://github.com/otaviodario), fundador da **Dario Dev Labs**.

[Portfolio](https://dariodevlabs.pages.dev/) · [LinkedIn](https://www.linkedin.com/in/otaviodario/)

## Licença

[MIT](LICENSE)
