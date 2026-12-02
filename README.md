# Patrimo · carteira de investimentos

Site gratuito (GitHub Pages) para acompanhar investimentos do Brasil, EUA e Europa em um só lugar, com fundo preto.

- **Painel**: Selic, CDI, IPCA, juro real, dólar, Ibovespa e Bitcoin no topo; patrimônio total, variação do dia, rentabilidade sobre o preço médio, evolução, alocação por classe e ativos acompanhados.
- **Mercado**: ~550 ativos: ações, BDRs, FIIs e ETFs da B3, ações e ETFs dos EUA e da Europa, índices, moedas, commodities e as 100 maiores criptomoedas (qualquer outra pela busca). Filtros por país (Brasil, EUA, Europa), tipo, tamanho (10/20/50/100 maiores por valor de mercado) e "só com desconto", com ranking pela nota de desconto e colunas de P/VP (P/B), desconto e valor de mercado.
- **Oportunidades**: nota de desconto (0–100) comparando cada ativo com os pares: preço justo de Graham, preço teto de Bazin, P/L, P/VP, dividend yield e distância da máxima de 52 semanas. Não é recomendação de investimento.
- **Carteiras**: várias carteiras, vistas juntas ou separadas. Bolsa, cripto, renda fixa (% do CDI, Selic+, IPCA+, prefixado) e caixa em moedas. Backup/importação em JSON. Os dados ficam só no navegador. Separada por tipo (FIIs, ações brasileiras, ações americanas, cripto, renda fixa…), com "+" em cada grupo. Quatro layouts para ver as posições: **Lista** (tabela), **Cards** (gráfico em cada ativo, 4 por linha, com período próprio: 1D, 1M, 3M, 6M, 12M ou desde uma data), **Compacto** (blocos pequenos) e **Mapa** (tamanho = peso, cor = resultado no período). Ordenação por valor, maior alta, maior queda, maior desconto ou A–Z. Indicadores que o usuário liga/desliga em cada posição: P/VP (P/B nos EUA/Europa), desconto ou ágio com a leitura "com desconto / preço justo / acima do justo", P/L (P/E), dividend yield, nota e preço atual × preço médio.
- **Busca**: janela de busca (computador e celular) com filtros por tipo; atalho `/` ou Ctrl+K. Botão direito (ou Ctrl+clique) em qualquer ativo abre ele em uma nova guia.
- **R$ ou US$**: cada ativo pode ser visto em reais ou em dólar (cripto e ativos dos EUA começam em dólar). Cripto com preço ao vivo pela Binance no gráfico de 1 dia.
- **Imposto de Renda**: Bens e Direitos com grupo/código e discriminação pronta para copiar, proventos isentos, JCP, resultado mensal de renda variável (isenção de R$ 20 mil, DARF 6015, prejuízos a compensar) e ganhos no exterior (Lei 14.754/2023).
- **Conta (opcional)**: usuário e senha, sem e-mail, com pergunta de recuperação. As carteiras ficam criptografadas no aparelho (AES-256-GCM; chave derivada da senha com PBKDF2-SHA256, 600 mil rodadas). Esqueceu a senha e a resposta, os dados não voltam. Para usar em outro aparelho: Conta → "Levar para outro aparelho" (arquivo que continua criptografado). Bloqueia sozinha após 30 min sem uso.
- **Proventos**: renda passiva projetada (12 meses e média mensal), dividend yield e yield sobre o custo, recebido por mês e calendário estimado dos próximos pagamentos.
- **Ferramentas**: metas de alocação por classe com cálculo de quanto aportar em cada uma, comparação de até 4 ativos (rentabilidade e indicadores), alertas de preço com notificação e simulador de juros compostos / independência financeira.
- **Comparação com índices**: carteira contra CDI, IPCA, Ibovespa e S&P 500 no gráfico do painel.
- **Importar da B3, Binance, Inter ou outra corretora**: lê no navegador os arquivos exportados (B3: Negociação, Posição e Movimentação em Excel; Binance: histórico de transações ou de negociações em CSV; Inter e outras: CSV/Excel com data, ativo, compra/venda, quantidade e preço, com escolha manual das colunas quando o nome não é reconhecido). Calcula quantidade e preço médio, mostra o antes/depois para conferir e não duplica ao reimportar. Proventos recebidos da Movimentação da B3 aparecem na aba Proventos.
- **Importar lista**: cole linhas como `PETR4 100 35,50` para montar a carteira de uma vez.
- **Widgets**: atalho na tela inicial do celular, janela flutuante sempre por cima no computador (Chrome/Edge) e instalação como app (PWA).

## De onde vêm os dados

| Dado | Fonte | Atualização |
|---|---|---|
| Ações, FIIs, ETFs, BDRs e Ibovespa (preço do dia) | B3, serviço público de cotações (no navegador) | a cada 1 min no pregão (a B3 libera com 15 min de atraso) |
| Ações, ETFs e índices dos EUA/Europa, histórico | Yahoo Finance via `yfinance` (GitHub Actions) | pedido a cada 15 min; na prática o GitHub roda a cada 1–2 h |
| Indicadores (P/L, P/VP, ROE, valor de mercado, preço-alvo dos analistas) | Yahoo Finance | 1 vez por dia |
| Criptomoedas | CoinGecko (no navegador) | a cada ~75 s |
| Dólar, euro, libra, franco | AwesomeAPI (no navegador) | a cada 30 s |
| CDI, Selic, IPCA | Banco Central do Brasil (SGS) | 1 vez por dia |

## Estrutura

```
index.html, widget.html, css/, js/      site estático
manifest.webmanifest, sw.js, icons/     app instalável (PWA)
scripts/universe.py                     lista de ativos acompanhados (edite para incluir/remover)
scripts/fetch_market.py                 gera data/market.json, data/hist/*, data/fundamentals.json, data/rates.json
.github/workflows/site.yml              roda o script e publica no GitHub Pages
```

## Rodar no computador

```bash
pip install -r scripts/requirements.txt
python scripts/fetch_market.py --out data
python -m http.server 8770
```

Depois abra http://localhost:8770.

## Publicar (uma vez)

1. O repositório precisa ser **público** (GitHub Pages grátis só publica repositórios públicos).
2. *Settings → Pages → Build and deployment → Source: **GitHub Actions***.
3. *Actions → "Atualizar cotações e publicar o site" → Run workflow*.
4. O site fica em `https://<usuário>.github.io/<repositório>/`.

## Segurança

- Content Security Policy: o site só executa scripts dele mesmo (a biblioteca de gráficos é servida localmente, conferida pelo hash publicado no jsDelivr) e só conversa com as APIs listadas.
- Tudo que vem de fora (backup, arquivos de corretora, link do widget, nomes vindos de APIs) é validado campo a campo e escapado antes de aparecer na tela.
- GitHub Actions fixadas por commit e dependência Python com versão exata.
- Os dados da carteira ficam no navegador de cada pessoa; nada é enviado a servidores do site. Com conta, ficam só criptografados (nenhuma cópia em texto).
- A biblioteca de gráficos é carregada com `integrity` (o navegador recusa se um byte mudar) e `.gitattributes` impede o Git de alterar o arquivo.
- O site se recusa a abrir dentro de um frame de outro site (clickjacking).
- Dependabot abre PRs semanais quando uma Action ou o yfinance têm versão nova.
