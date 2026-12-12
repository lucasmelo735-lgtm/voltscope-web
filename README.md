# VoltScope Web

**UPStation Games — Bench Tools | v0.1.0 alpha experimental**

Versão independente para navegador do VoltScope Bench, adaptada do código Rust fornecido (24/06/2026). Deriva de [rusty_meter](https://github.com/markusdd/rusty_meter), de Markus Krause, sob licença MIT. A versão desktop permanece intacta.

## Recursos
- Web Serial / SCPI: identificação `*IDN?`, função `FUNC?`, leitura `MEAS?`, comandos CONF e RATE.
- Interface PT-BR, gráfico temporal, estatísticas, função, escala e taxa de aquisição.
- Trigger por nível, pré/pós-trigger, limite de parada e duração máxima, captura instantânea.
- Lista de VREGs, revisão, confirmação, substituição autorizada e seleção automática da próxima malha.
- Gravação contínua; exportação CSV, JSON e TXT; importação JSON; armazenamento local das capturas confirmadas.
- Simulação identificada, sem hardware. PWA com cache local após primeiro acesso.

## Uso
Chrome ou Edge no computador, em HTTPS ou localhost. No Windows, instale o driver USB serial se necessário e feche o VoltScope Bench desktop antes de abrir a COM.
1. Conecte o multímetro via USB (padrão 115200 baud, 8N1).
2. Clique em Conectar USB e selecione a COM. O software consulta a função atual antes de medir, sem alterá-la automaticamente.
3. Para testar sem hardware, clique em Simulação.
4. Cole a lista de VREGs, uma por linha; escolha a malha, ajuste limites e arme o trigger.
5. Revise e confirme. Exporte JSON para backup.

## Execução local
Não há dependências de frontend. Na pasta do repositório, execute `python -m http.server 8080` e abra http://localhost:8080/ em Chrome/Edge. Não abra via file://.

Testes: Node.js 20+; `node --test tests.mjs`.

## Hospedagem
Frontend estático. No GitHub: Settings → Pages → Deploy from a branch → main / (root). A disponibilidade de Pages em repositórios privados depende do plano e das permissões GitHub. Não altere a visibilidade sem autorização do proprietário.

## Limitações
- Alpha ainda sem validação em hardware. Prioridade XDM1241; XDM1041 e XDM2041 experimentais.
- Escala e taxa são solicitadas, não lidas de volta; a função é confirmada com FUNC?. Firmwares antigos XDM1041/1241 (<4.3.0) têm correção de inversão DIOD/CONT.
- Sobrecarga, alteração de modo ou falha de comunicação interrompem capturas ativas. Timestamps correspondem ao recebimento das amostras. Não substitui um osciloscópio.
- Capturas de demonstração são marcadas como simuladas. Não as use em diagnósticos reais.
- Confira pontas de prova e condições do circuito antes de mudar função.
- Armazenamento local tem limite. Exporte JSON; capturas em revisão e gravações contínuas não são recuperadas automaticamente.
- Ainda não implementados: XLSX, histogramas, idioma inglês, perfis dedicados, comparação de curvas, terminal SCPI.
- A aquisição em segundo plano pode ser limitada pelo navegador. Mantenha a aba ativa.
- Não envia medições a servidores. Não substitui a versão desktop antes da validação física.

## Licença
MIT — [LICENSE](LICENSE). Autoria original preservada.
