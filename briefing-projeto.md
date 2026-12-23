# Briefing: App de Deteção e Atualização de Keys para Rekordbox

## Contexto e Problema

Os DJs de Hard Techno e subgéneros perdem muito tempo a corrigir tonalidades porque o Rekordbox falha cerca de 50% das keys neste estilo.
O Mixed in Key resolve o problema, mas é pago. O KeyFinder é grátis, mas obriga a escrever a key nos comentários e a atualizar o campo Key no Rekordbox manualmente.

## Objetivo

Criar uma aplicação que:

1. Analise a tonalidade (key) das tracks com alta precisão para música eletrónica pesada (Hard Techno, Schranz, Industrial).
2. Atualize diretamente o campo `Key` (Tonalidade) no Rekordbox sem intervenção manual track a track.

## Requisitos Críticos (Invioláveis)

- **Zero risco para a biblioteca:** A app nunca pode corromper a base de dados do Rekordbox, apagar tracks, perder cue points ou obrigar a reanalisar a biblioteca inteira.
- **Backups obrigatórios:** Qualquer escrita tem de fazer backup automático antes de mexer em ficheiros ou bases de dados.
- **Formatos de áudio:** Tem de lidar bem com `.wav` (que tem limitações conhecidas em tags ID3), além de `.mp3`, `.flac` e `.aiff`.

---

## Plano de Execução para os Agentes

### Fase 1: Pesquisa em Paralelo (3 Subagentes)

Lança os 3 subagentes abaixo em simultâneo. Cada um deve gravar o seu relatório no ficheiro indicado, sem mexer nos ficheiros dos outros.

**Agente 1: Motores de Análise de Key e Ferramentas GitHub**

- **Output:** `docs/01-motores-key.md`
- **Tarefa:** Pesquisar projetos open-source no GitHub e bibliotecas (Python, C++, Rust) para deteção de tonalidade musical. Comparar `libKeyFinder`, `Essentia`, `Madmom`, `Librosa` e alternativas recentes. Avaliar precisão em música eletrónica/techno, velocidade de processamento, licenças e facilidade de integração.

**Agente 2: Funcionamento Interno do Rekordbox e Mixed in Key**

- **Output:** `docs/02-rekordbox-integracao.md`
- **Tarefa:** Investigar como o Rekordbox 6 e 7 guarda as keys (base de dados SQLite encriptada `master.db` vs ficheiro `rekordbox.xml`). Pesquisar bibliotecas como `pyrekordbox` e perceber exatamente como o Mixed in Key (ou ferramentas semelhantes) injeta dados no Rekordbox sem estragar a biblioteca.

**Agente 3: Metadados, Ficheiros WAV e Segurança**

- **Output:** `docs/03-seguranca-e-formatos.md`
- **Tarefa:** Investigar como evitar perda de dados ao alterar a biblioteca do Rekordbox. Documentar o problema da escrita de tags em ficheiros `.wav` vs atualização exclusiva na base de dados do Rekordbox. Listar os riscos de corrupção (ex: mexer na BD com o Rekordbox aberto) e as melhores práticas de rollback.

---

### Fase 2: Arquitetura Backend (1 Subagente com Modelo Forte)

**Regra:** Só iniciar depois de os 3 ficheiros da Fase 1 estarem concluídos.

**Agente 4: Arquiteto de Software**

- **Input:** Ler `docs/01-motores-key.md`, `docs/02-rekordbox-integracao.md` e `docs/03-seguranca-e-formatos.md`.
- **Output:** `docs/04-arquitetura-backend.md`
- **Tarefa:** Com base nos factos recolhidos, propor a arquitetura técnica do backend. Definir:
  1. Stack recomendada (ex: Python, Tauri/Rust, Electron/Node) justificando a escolha para uma app desktop local.
  2. Fluxo de dados completo (leitura da biblioteca, análise em lote/paralelo, backup, escrita segura).
  3. Mecanismos de segurança (deteção se o Rekordbox está aberto, dry-run/pré-visualização antes de gravar, botão de reverter).
  4. Estrutura de pastas e plano de MVP em 3 etapas.
