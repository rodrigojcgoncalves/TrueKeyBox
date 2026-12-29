<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.svg">
  <img alt="TrueKeyBox — Análise harmónica de tonalidade para Rekordbox com motor S-KEY" src="assets/banner-dark.svg" width="100%">
</picture>

<br>

[![Release](https://img.shields.io/github/v/release/rodrigojcgoncalves/TrueKeyBox?style=for-the-badge&color=0A84FF)](https://github.com/rodrigojcgoncalves/TrueKeyBox/releases/latest)
[![Licença: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-1C1E22?style=for-the-badge)](LICENSE)
[![Plataforma: Windows x64](https://img.shields.io/badge/Platform-Windows%20x64-1C1E22?style=for-the-badge)](https://github.com/rodrigojcgoncalves/TrueKeyBox/releases/latest)
[![Rekordbox 7.2.18+](https://img.shields.io/badge/Rekordbox-7.2.18%2B-1C1E22?style=for-the-badge)](#segurança-e-arquitetura)
[![Stack: Tauri 2 · Rust · React](https://img.shields.io/badge/Stack-Tauri%202%20%C2%B7%20Rust%20%C2%B7%20React-1C1E22?style=for-the-badge)](#stack-tecnológica)

<p>
  <a href="README.md">English</a> | <strong>Português</strong>
</p>

<p>
  <a href="#funcionalidades">Funcionalidades</a> &middot;
  <a href="#capturas-de-ecrã">Capturas de ecrã</a> &middot;
  <a href="#segurança-e-arquitetura">Segurança e Arquitetura</a> &middot;
  <a href="#instalação">Instalação</a> &middot;
  <a href="#utilização">Utilização</a> &middot;
  <a href="#stack-tecnológica">Stack Tecnológica</a> &middot;
  <a href="#roadmap">Roadmap</a> &middot;
  <a href="CHANGELOG.md">Changelog</a>
</p>

</div>

---

O **TrueKeyBox** é uma aplicação desktop open-source para Windows que deteta tonalidades musicais localmente através do modelo neuronal **S-KEY** (`skey.onnx`) e grava as alterações diretamente na `master.db` encriptada do Rekordbox com backup atómico verificado.
Os teus ficheiros de áudio (`.wav`, `.aif`, `.aiff`, `.mp3`, `.flac`) são abertos estritamente em modo **só leitura** e nunca são modificados — eliminando riscos de corrupção de cabeçalhos WAV ou erros `E-8305` em CDJs.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/dark_analysis.png">
  <source media="(prefers-color-scheme: light)" srcset="img/hero-light.png">
  <img alt="Tabela de revisão harmónica do TrueKeyBox com badges coloridos Camelot" src="img/dark_analysis.png" width="100%">
</picture>
</div>

---

## Funcionalidades

Tudo o que está abaixo já se encontra implementado e validado na **v0.2.0**:

- **Motor neuronal S-KEY local (`skey.onnx`):** Descodificação em Rust puro (`Symphonia`, sem FFmpeg), reamostragem (`rubato` para 22,05 kHz mono), agregação ponderada em janelas de 30s, validação SHA-256 do modelo ONNX e inferência paralela em CPU (`ort` + `rayon`) com cancelamento cooperativo.
- **Pré-escuta rápida de áudio nativa (`rodio` + `symphonia`):** Ouve qualquer faixa diretamente na tabela a partir dos ~40% da duração com barra compacta de controlo no rodapé (reproduzir/pausar/parar), suportando `.wav`, `.aif`/`.aiff`, `.mp3`, `.flac` e `.m4a`, libertando imediatamente o ficheiro antes de escritas ou restauros.
- **Promoção de alternativas Top-3 em 1 clique:** Clica na 2.ª ou 3.ª sugestão S-KEY (no popover de Key nova ou na coluna Top-3) para ajustar manualmente a tonalidade na sessão sem alterar a `app.db`, com indicador discreto, reversão de 1 clique e sincronização em toda a tabela, filtros e escrita.
- **Diagnóstico de erros e abrir no Explorador:** Tooltips legíveis em EN/PT nas faixas com erro acompanhados de um botão para localizar o ficheiro (ou a pasta pai existente mais próxima) no Explorador do Windows via API nativa Windows Shell.
- **Cache local persistente (`app.db`):** Gera impressões digitais por caminho, tamanho, data de modificação e SHA-256 parcial (1 MiB inicial e final), permitindo reutilizar resultados instantaneamente entre playlists e sessões.
- **Notação harmónica e roda de cores:** Suporte completo para **Camelot** (`1A`–`12B`), **Classic** (`Am`–`C`) e **Open Key** (`1m`–`1d`) com badges coloridos consistentes (contraste WCAG AA), preservando o alternador nativo Alphanumeric/Classic no Rekordbox.
- **Fluxo de análise e filtragem flexível:** Filtra por `Todas`, `Por analisar`, `Divergentes`, `Alta conf.` ou `Baixa conf.`, usa os atalhos `Ctrl+F` / `Esc`, analisa 1 faixa, selecionadas ou visíveis num clique (com confirmação acima de 200 faixas) e ordena musicalmente por qualquer coluna.
- **Interface desktop limpa e suporte:** Temas Claro suave e Escuro adaptativos, interface bilingue **English / Português**, árvore de playlists colapsável, vista `"Adicionadas recentemente"` (últimas 100 faixas locais), verificação silenciosa de atualizações no GitHub, reporte de erros integrado e proteção ao fechar a janela durante análises, escritas ou restauros.
- **Proteção da base de dados e rollback de 1 clique:** Deteção em tempo real de `rekordbox.exe` e `rekordboxAgent.exe`, escrita transacional `BEGIN IMMEDIATE` com verificação pré-escrita anti-TOCTOU, backup atómico SHA-256, pré-visualização da reversão por faixa (`9A -> 1B`) e restauro *bit-exact* com rollback guard automático.

---

## Capturas de ecrã

| Ecrã Inicial | Definições (Geral e Ver) | Backups e Detalhes de Rollback |
| :---: | :---: | :---: |
| <img src="img/load.png" alt="Ecrã inicial do TrueKeyBox com guia rápido em 3 passos" width="100%"> | <img src="img/settings.png" alt="Painel de Definições com idioma, notação, limiar e backups" width="100%"> | <img src="img/backups.png" alt="Modal de Backups e Rollback com detalhe de reversão por faixa" width="100%"> |

---

## Segurança e Arquitetura

O TrueKeyBox trata a `master.db` do Rekordbox como uma fronteira crítica de confiança e falha sempre fechado caso qualquer pré-verificação ou pós-verificação seja inconclusiva.

```mermaid
flowchart LR
    A["Audio Files (Read-Only)"] --> B["S-KEY ONNX Engine"]
    B --> C["Local Cache (app.db)"]
    C --> D["Pre-flight Checks (Process + Exclusive Lock + SHA-256 Backup)"]
    D --> E["Rekordbox master.db (SQLCipher)"]
```

### Camadas de Proteção de Escrita

1. **Guarda de processos em tempo real:** Polling leve automático (a cada 4 segundos com a janela ativa, pausado quando minimizada) aliado a uma validação obrigatória no backend bloqueia qualquer escrita ou restauro enquanto `rekordbox.exe` ou `rekordboxAgent.exe` estiver ativo. A navegação com o Rekordbox aberto lê automaticamente de uma cópia temporária isolada.
2. **Lock exclusivo no Windows:** Obtém acesso exclusivo sem partilha (`share_mode(0)`) sobre `master.db` e sidecars `-wal`/`-shm`/`-journal` antes do backup, garantindo que nenhum outro processo ou agente de sincronização tem o ficheiro aberto.
3. **Integridade pré-escrita e backup atómico:** Executa `PRAGMA cipher_integrity_check` (tem de devolver 0 erros) e `PRAGMA quick_check` (`ok`), copia `master.db` e sidecars para a pasta isolada da aplicação (`%APPDATA%\org.truekeybox.app\backups\`), valida hashes SHA-256, grava `manifest.json` com o detalhe canónico por faixa e publica o backup atomicamente antes de abrir a BD em modo de escrita.
4. **Escrita transacional fiel ao contrato do Rekordbox:** Volta a validar processos do Rekordbox e o SHA-256 da `master.db` antes de abrir em `ReadWrite`, executando uma transação SQLite única `BEGIN IMMEDIATE` que relê cada registo alvo, revalida a guarda otimista de `KeyID`, altera exclusivamente `djmdContent.KeyID` (apontando apenas para entradas Camelot já existentes em `djmdKey`, sem nunca criar linhas novas), incrementa `TrackInfoUpdated + 1`, atualiza `rb_local_usn` / `updated_at` e avança `agentRegistry.localUpdateCount`. Faixas de streaming (`ServiceID != 0`) são sempre excluídas.
5. **Pós-verificação e rollback automático:** Revalida `cipher_integrity_check`, `quick_check`, contagens das tabelas (`djmdContent`, `djmdKey`, `djmdCue`, `djmdSongPlaylist`), `localUpdateCount` e o `KeyID` de cada faixa gravada. Qualquer erro a meio do lote ou na pós-verificação move automaticamente a versão alterada para quarentena e restaura o backup *bit-exact* com staging em ficheiros temporários e rollback guard automático.
6. **Deteção de alterações posteriores no restauro manual:** Antes de um rollback manual, o TrueKeyBox compara o SHA-256 atual da `master.db` com `post_write_sha256` e verifica backups mais recentes, avisando explicitamente caso o restauro substitua edições posteriores feitas no Rekordbox (mantendo sempre a versão atual guardada em `%APPDATA%\org.truekeybox.app\quarantine\`).

---

## Instalação

### Para DJs (Windows x64)

1. Descarrega o instalador mais recente para Windows (`TrueKeyBox_0.2.0_x64-setup.exe`) na página de [GitHub Releases](https://github.com/rodrigojcgoncalves/TrueKeyBox/releases/latest).
2. Executa o instalador (o WebView2 já vem incluído no Windows 10/11 e o modelo S-KEY ONNX está empacotado automaticamente).
3. Abre o **TrueKeyBox** — a biblioteca local do Rekordbox é localizada automaticamente através do `options.json`.

### Compilar a partir do Código-Fonte (Programadores)

**Pré-requisitos (Windows x64):**
- [Rust toolchain](https://rustup.rs/) (alvo MSVC estável)
- [Node.js](https://nodejs.org/) (v20+)
- Visual Studio 2022 Build Tools (`Desktop development with C++`) e Perl (para compilação vendored de OpenSSL/SQLCipher)
- Microsoft Edge WebView2 Runtime (pré-instalado no Windows 10/11)

```powershell
git clone https://github.com/rodrigojcgoncalves/TrueKeyBox.git
cd TrueKeyBox
npm install

# Executar em modo de desenvolvimento
npm run tauri dev

# Gerar executável de produção e instalador Windows NSIS
npm run tauri build
```

---

## Utilização

1. **Fecha o Rekordbox antes de gravar:** Podes explorar playlists e analisar faixas com o Rekordbox aberto, mas tanto `rekordbox.exe` como `rekordboxAgent.exe` têm de estar fechados para desbloquear **Aplicar alterações** e **Restaurar**.
2. **Escolhe uma playlist ou `"Adicionadas recentemente"`:** Seleciona uma playlist na barra lateral (ou `"Adicionadas recentemente"` com as últimas 100 faixas locais). Clica em **Analisar visíveis**, marca faixas específicas para **Analisar selecionadas** ou usa o botão de análise individual em cada linha.
3. **Revê e aplica com segurança:** Verifica os badges Camelot, percentagens de confiança e divergências (usa **Selecionar divergentes** para marcar alterações de alta confiança num clique). Confirma **Aplicar alterações** — o TrueKeyBox cria o backup de `master.db`, aplica o lote e valida a integridade automaticamente. Ao abrir o Rekordbox, todas as keys surgem atualizadas mantendo cues, beatgrids e waveforms intactos.

> **Dica:** Evita executar *"Reload Tags"* no Rekordbox sobre as faixas atualizadas e considera desativar a análise automática de Key em `Preferências > Análise` para impedir que o Rekordbox sobrescreva as tuas tonalidades.

---

## Stack Tecnológica

| Camada | Tecnologia | Função |
| --- | --- | --- |
| Shell Desktop | **Tauri 2.0** | Janela nativa Windows, comandos IPC tipados, instalador NSIS |
| Backend Core | **Rust** (`key-core`, `safety`, `rb-library`, `analysis`, `app-store`) | Descodificação de áudio, inferência de key e pipeline seguro SQLCipher |
| Interface | **React 19 + TypeScript + Vite** | Tabela virtualizada, temas Claro/Escuro, i18n EN/PT |
| BD Rekordbox | **SQLCipher / `rbox` 0.3.2** | Leitura da coleção e escrita transacional fiel ao contrato |
| Áudio e ML | **Symphonia + rubato + `rodio` + `ort` + S-KEY ONNX** | Descodificação em Rust puro, reamostragem 22,05 kHz, pré-escuta nativa a 40% e modelo neuronal de 24 keys |

---

## Roadmap

| Estado | Versão | Âmbito |
| --- | --- | --- |
| **Lançado** | `v0.1.0` | Motor S-KEY ONNX local, cache persistente (`app.db`), Camelot/Classic/Open Key, análise individual e em lote, ordenação musical por coluna, temas Claro/Escuro, i18n EN/PT, backups atómicos SHA-256, pré-visualização de reversão por faixa, rollback *bit-exact* com quarentena, instalador Windows x64 NSIS |
| **Lançado** | `v0.2.0` | Pré-escuta nativa em Rust a 40% (`rodio`), promoção de alternativas Top-3 em 1 clique com reversão, diagnóstico de erros e abrir no Explorador do Windows, proteção ao fechar a janela, filtro `Por analisar`, atalhos `Ctrl+F`/`Esc`, verificação silenciosa de atualizações, reporte de erros integrado e hardening completo de segurança/TOCTOU/CSP/integridade ONNX |
| **Planeado** | `v0.3+` | Capas de álbum, filtro interativo de roda Camelot, suporte macOS, ferramentas de inspeção de waveforms/cues, opções opcionais de sincronização de tags |

---

## Aviso Legal e Licença

O TrueKeyBox é um projeto open-source independente e **não tem qualquer afiliação, patrocínio ou endosso da AlphaTheta Corporation ou da Pioneer DJ**. Mantém sempre cópias de segurança independentes da tua biblioteca de DJ.

Consulta [CHANGELOG.md](CHANGELOG.md) para as notas de lançamento completas.
Distribuído sob a licença **GNU General Public License v3.0** — vê [LICENSE](LICENSE) para mais detalhes.
