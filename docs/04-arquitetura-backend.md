# 04 — Arquitetura Técnica do Backend (Fase 2)

> **Âmbito:** Fase 2 do [briefing-projeto.md](../briefing-projeto.md), baseada em [01-motores-key.md](01-motores-key.md), [02-rekordbox-integracao.md](02-rekordbox-integracao.md) e [03-seguranca-e-formatos.md](03-seguranca-e-formatos.md).
> **Estado:** Documento de arquitetura. **Não contém código da aplicação.** As decisões marcadas como **FECHADA** foram impostas pelo projeto; as marcadas como **A VALIDAR (Etapa 0)** dependem de inspeção empírica antes de se escrever código da app.

---

## 0. Decisões Fechadas do Projeto

| # | Tema | Decisão (FECHADA) |
| --- | --- | --- |
| D1 | Âmbito e licença | App desktop open-source no GitHub, **GPL-3.0**, **apenas Windows**. |
| D2 | Versão alvo | **Rekordbox 7.2.18**, biblioteca local (~4.200 faixas). Excluir sempre faixas de streaming (`ServiceID != 0`). |
| D3 | Etapa 0 | Scripts **Python descartáveis**: validar leitura/escrita numa **cópia** de `master.db` e correr benchmark (`Rekordbox Key` vs `Comentários/KeyFinder` vs `S-KEY`; `MusicalKeyCNN → ONNX` opcional). |
| D4 | Stack MVP | **Tauri (Rust)** + **React/TypeScript**. `rbox` (Rust) para `master.db`, `Symphonia` para descodificação (sem FFmpeg), `ort` (ONNX Runtime) para inferência, paralelismo com `rayon`. |
| D5 | Escrita | **Exclusivamente** `master.db` → `djmdContent.KeyID`. **Nunca** modificar ficheiros de áudio. Sem modo híbrido, sem bibliotecas de escrita de tags. |
| D6 | Interface MVP | Árvore de pastas + playlists normais (sem Smart Playlists), vista "Adicionadas recentemente", cache de análise, Camelot por defeito, tabela de revisão com pré-seleção de divergências de alta confiança, protocolo de segurança completo com rollback de 1 clique. |
| D7 | Validação | `djmdKey` real tem **48 entradas** (não 24). Inspeção empírica de `djmdKey`, `usn`, `rb_local_usn`, `updated_at` numa cópia isolada da `master.db` (RB 7.2.18) **antes de qualquer código da app**. |

### 0.1 Como estas decisões resolvem os conflitos da Fase 1

| Conflito identificado na Fase 1 | Resolução |
| --- | --- |
| Licenças (`rbox` GPL-3.0 vs. stack permissiva) | Projeto é GPL-3.0 → `rbox` é compatível. `skey`/`ort`/`onnxruntime` (MIT), `rayon`/`Tauri` (MIT/Apache-2.0) e `Symphonia` (MPL-2.0) são compatíveis com GPL-3.0. |
| MVP só `master.db` vs. híbrido | Só `master.db` (D5). O risco de *Reload Tags* passa a ser mitigado por UX + histórico de keys aplicadas (§6.6). |
| `.wav` e erro `E-8305` em CDJ | Eliminado: ficheiros de áudio são estritamente *read-only*. |
| `mutagen` GPL-2.0 / `lofty-rs` | Fora do MVP (sem escrita de tags). Leitura de metadados usa apenas o que `rbox`/Symphonia já expõem. |
| `pyrekordbox` testado só até RB 7.0.9 | Etapa 0 valida com `rbox` (bindings Python) **e** `pyrekordbox`/SQL bruto como verificação cruzada, no RB **7.2.18** real. |
| `djmdKey` com 24 vs. 48 entradas | Mapeamento dinâmico `ScaleName → (tónica, modo)` gerado a partir da BD real (§5.3), nunca IDs *hardcoded*. |
| Nomes dos backups nativos (`master.backup.db.1` vs `master.backup2.db`) | Etapa 0 lista os nomes reais. Regra única: a app **nunca toca** em `master.backup*`. |
| Checkpoint de `skey-onnx` (60k vs 1M) | Irrelevante para a decisão: o benchmark da Etapa 0 mede o ficheiro real que vai ser distribuído. |

---

## 1. Visão Geral da Arquitetura

```mermaid
flowchart LR
    subgraph UI["Frontend React/TypeScript (WebView2)"]
        T["Árvore de pastas/playlists"]
        R["Tabela de revisão"]
        H["Histórico e rollback"]
    end

    subgraph CORE["Backend Rust (Tauri)"]
        CMD["Comandos Tauri + eventos de progresso"]
        LIB["rb-library: leitura via rbox"]
        AN["analysis: Symphonia + resample + ort + rayon"]
        CACHE["analysis-cache (SQLite local da app)"]
        KEYS["key-core: notação, Camelot, mapeamento djmdKey"]
        SAFE["safety: processos, locks, integridade, versão/esquema"]
        BK["backup: snapshot, manifesto SHA-256, restauro"]
        WR["writer: transação KeyID via rbox"]
    end

    subgraph EXT["Sistema (só leitura, exceto master.db)"]
        DB[("master.db + -wal/-shm")]
        AUD[("Ficheiros de áudio")]
        BKD[("Pasta de backups da app")]
    end

    T --> CMD
    R --> CMD
    H --> CMD
    CMD --> LIB --> DB
    CMD --> AN --> AUD
    AN <--> CACHE
    CMD --> KEYS
    CMD --> SAFE
    SAFE --> BK --> BKD
    BK --> WR --> DB
```

**Princípios:**
1. **Read-only por omissão.** Todo o fluxo de navegação e análise abre `master.db` em modo leitura. O único caminho de escrita passa obrigatoriamente pelo pipeline `safety → backup → writer → verificação` (§6).
2. **Áudio imutável.** Os ficheiros de áudio só são abertos para leitura (Symphonia). Não existe nenhuma dependência capaz de escrever tags.
3. **Lógica pura separada do Tauri.** Notação, mapeamento de keys, decisão de pré-seleção e cálculo de diffs vivem em crates sem dependência de Tauri, testáveis com `cargo test` e *fixtures* sintéticas.
4. **Falhar fechado.** Qualquer verificação inconclusiva (versão desconhecida, esquema diferente, integridade ≠ `ok`, lock falhado) bloqueia a escrita.

---

## 2. Stack e Dependências

| Camada | Tecnologia | Licença | Papel | Notas / riscos |
| --- | --- | --- | --- | --- |
| Shell desktop | **Tauri 2** (WebView2) | MIT/Apache-2.0 | Janela, IPC, instalador NSIS/MSI | WebView2 já incluído no Windows 10/11 atualizados. |
| Frontend | **React + TypeScript** (Vite) | MIT | UI | Tabela virtualizada para ~4.200 linhas (ex.: TanStack Table/Virtual). |
| Acesso a `master.db` | **`dylanljones/rbox`** (crate Rust) | GPL-3.0 | Leitura de conteúdo/playlists e escrita de `KeyID` | **A VALIDAR (Etapa 0):** suporte a RB 7.2.18, granularidade da API de *update*, tratamento de `usn`/`rb_local_usn`/`updated_at`, origem da chave SQLCipher e dependências nativas de SQLCipher em Windows. |
| Descodificação | **`pdeljanov/Symphonia`** | MPL-2.0 | PCM de `.wav`, `.aiff`, `.flac`, `.mp3` | Confirmar na Etapa 1 cobertura de WAV 24-bit/32-bit float, `WAVE_FORMAT_EXTENSIBLE` e AIFF. Faixas não descodificáveis → estado "erro", nunca *crash*. |
| Reamostragem | **`rubato`** (crate) | MIT | 44.1/48 kHz → 22.05 kHz mono (entrada do S-KEY) | Dependência adicional necessária e não listada nas decisões fechadas; puro Rust, sem FFmpeg. |
| Inferência | **`ort`** (ONNX Runtime) + `onnxruntime.dll` | MIT/Apache-2.0 + MIT | Execução de `skey.onnx` (e `keynet.onnx` se aprovado) | Usar CPU Execution Provider. Distribuir a DLL como recurso do Tauri (versão fixada), não descarregar em runtime. |
| Paralelismo | **`rayon`** | MIT/Apache-2.0 | Pool de workers decode+inferência | Ver §4.3 sobre *oversubscription* com threads internas do ONNX Runtime. |
| Cache da app | **SQLite** não encriptado (ex.: `rusqlite` com SQLite *bundled*) | MIT/Public Domain | Cache de análise, histórico de escritas, índice de backups | BD **própria da app**, separada de `master.db`. |
| Hash | `sha2` | MIT/Apache-2.0 | Manifestos SHA-256 e impressões digitais de ficheiros | — |
| Processos | `sysinfo` (ou WinAPI `windows` crate) | MIT | Deteção de `rekordbox.exe` / `rekordboxAgent.exe` | — |
| Modelo principal | **`skey.onnx`** (`deezer/skey` → `musetric/skey-onnx`) | MIT | Classificador de 24 tonalidades | Incluir atribuição em `THIRD_PARTY_LICENSES`. |
| Modelo opcional | `keynet.onnx` (`a1ex90/MusicalKeyCNN`) | Código MIT, **pesos não verificados** | Segundo voto | **Só entra no MVP** se (a) ganhar no benchmark e (b) a licença dos pesos for confirmada compatível com redistribuição GPL-3.0. |

**Etapa 0 (descartável):** Python 3.11/3.12 em `.venv`, com `rbox` (bindings Python), `pyrekordbox` + `sqlcipher3-wheels` (verificação cruzada e SQL bruto), `onnxruntime`, `soundfile`/`librosa` (decode/resample de referência), `torch` + `onnx` **apenas** se for exportado o `MusicalKeyCNN`. Nenhum destes pacotes entra na app final.

---

## 3. Etapa 0 — Validação Empírica (obrigatória antes de qualquer código da app)

### 3.1 Regras da Etapa 0

- Trabalha **sempre** sobre cópias em `etapa0/data/` (pasta ignorada pelo Git). A `master.db` real só é **lida** (cópia), exceto no Gate G6, que é uma escrita controlada com consentimento explícito.
- Rekordbox e `rekordboxAgent` fechados antes de cada cópia.
- Os scripts são descartáveis; o seu único produto permanente são **relatórios Markdown** em `docs/etapa0/` (sem nomes de ficheiros pessoais nem chaves) e um ficheiro de **impressão digital de esquema** (`schema-fingerprint-7.2.18.json`) usado pela app.

### 3.2 Scripts previstos (descrição; não implementados aqui)

| Script | Objetivo | Saída |
| --- | --- | --- |
| `00_snapshot` | Copiar `master.db` (+ `-wal`, `-shm`, `-journal` se existirem) para `etapa0/data/snapshots/<timestamp>/`, com manifesto SHA-256. Listar **todos** os ficheiros da pasta do Rekordbox (incl. nomes reais dos `master.backup*`). | Snapshot + inventário |
| `01_inspect_schema` | Abrir a cópia via `rbox` e via SQLCipher bruto. Exportar esquema completo de todas as tabelas `djmd*` e `agentRegistry`; *dump* integral de `djmdKey` (48 linhas); distribuição de uso de cada `KeyID` em `djmdContent`; valores distintos de `ServiceID`; valores de `Attribute`/flags em `djmdPlaylist`; colunas candidatas a "Date Added". | `docs/etapa0/schema-7.2.18.md` + `schema-fingerprint-7.2.18.json` |
| `02_diff_ui_edit` | **Experiência de referência:** snapshot A → abrir RB 7.2.18, alterar manualmente a Key de **uma** faixa na UI → fechar RB → snapshot B → *diff* linha-a-linha de todas as tabelas entre A e B. Revela exatamente o que o próprio Rekordbox altera (`KeyID`, `updated_at`, `usn`, `rb_local_usn`, `rb_local_synced`, contadores em `agentRegistry`, novas linhas em `djmdKey`, etc.). Repetir com uma key que **não** exista ainda em `djmdKey`, se aplicável. | "Contrato de escrita" de referência |
| `03_write_copy_rbox` | Na cópia, escrever `KeyID` em 3 faixas via `rbox`. *Diff* contra snapshot original e comparar com o contrato de `02`. Correr `cipher_integrity_check` + `quick_check` antes/depois. | Relatório de conformidade `rbox` vs. Rekordbox |
| `04_dataset` | Construir o *ground truth*: 50–100 faixas de Hard Techno/Schranz/Industrial da biblioteca, com key confirmada de ouvido (ou por consenso). Lista guardada em `etapa0/data/` (não versionada). | CSV privado |
| `05_benchmark` | Para cada faixa: Key do Rekordbox (`KeyID → ScaleName`), key extraída dos **Comentários** (resultados KeyFinder existentes), `S-KEY` (`onnxruntime`), e opcionalmente `MusicalKeyCNN`. Métricas: exata, MIREX ponderada, matriz de confusão (5ª, relativa, paralela), calibração da confiança (precisão por intervalo de probabilidade) e tempo por faixa. | `docs/etapa0/benchmark.md` (métricas agregadas, sem títulos) |
| `06_export_keynet` *(opcional)* | Exportar `keynet.pt` → ONNX e confirmar paridade numérica PyTorch vs. ONNX. | `keynet.onnx` local (não versionado até licença confirmada) |
| `07_live_gate` | Ver Gate G6. | Relatório de aceitação |

### 3.3 Inspeção específica de `djmdKey` (48 entradas)

Hipóteses a confirmar ou refutar (nenhuma é assumida como verdadeira):
- **H1:** `djmdKey` é preenchida **dinamicamente** pelo Rekordbox à medida que encontra strings de key (análise nativa, tags dos ficheiros, XML) — explicando duplicados como `Am`/`8A`, enharmónicos (`C#m`/`Dbm`) ou grafias alternativas.
- **H2:** Existe um subconjunto "canónico" usado pela análise nativa do Rekordbox (identificável pelas faixas analisadas pelo RB sem tags de key).
- **H3:** As colunas incluem, além de `ID`/`ScaleName`, `Seq`, `UUID`, flags `rb_*`, `usn`, `rb_local_usn`, `created_at`, `updated_at` (padrão das tabelas `djmd*`).
- **H4:** O tipo de `djmdContent.KeyID` (texto vs. inteiro) e a representação de "sem key" (`NULL`, `''`, `0`).

**Resultado exigido:** tabela `ID → ScaleName → (tónica 0–11, modo maior/menor) → Camelot → canónico?` para as 48 linhas, com cada linha classificada como `canónica`, `alias` ou `não interpretável`.

### 3.4 Gates de aprovação (Go / No-Go)

| Gate | Critério de aprovação | Se falhar |
| --- | --- | --- |
| **G1 — Acesso** | `rbox` abre a cópia da `master.db` do RB 7.2.18 em Windows e lê `djmdContent`, `djmdKey`, `djmdPlaylist`, `djmdSongPlaylist`. | Parar. Reavaliar com o autor do `rbox` (issue) antes de continuar. Não há fallback silencioso. |
| **G2 — Esquema** | 48 linhas de `djmdKey` 100% classificadas; colunas de "Date Added" e de tipo de playlist identificadas; `ServiceID` mapeado. | Completar inspeção; linhas não interpretáveis nunca serão usadas como alvo de escrita. |
| **G3 — Contrato de escrita** | `02_diff_ui_edit` documenta todas as colunas/tabelas que o RB altera numa edição manual de Key. | Sem contrato não há escrita. |
| **G4 — Conformidade `rbox`** | A escrita via `rbox` na cópia produz um *diff* equivalente ao contrato de G3 (mesmas colunas, mesma lógica de USN/timestamp) e integridade `ok` antes e depois. | Se `rbox` não permitir reproduzir o contrato: **decisão do projeto necessária** (contribuir upstream para o `rbox` ou acrescentar uma camada SQL mínima). Não decidir unilateralmente. |
| **G5 — Precisão** | S-KEY (ou ensemble) supera a key do Rekordbox no dataset de Hard Techno por margem relevante (alvo proposto: ≥ +10 p.p. MIREX ponderado) e não fica abaixo de KeyFinder. Limiar de "confiança alta" definido de forma a que as faixas acima dele tenham precisão exata ≥ 90% (alvo proposto). | Ajustar janelas/agregação, testar ensemble com `MusicalKeyCNN`; se mesmo assim falhar, rever o motor antes da Etapa 1. |
| **G6 — Teste real controlado** | Com consentimento explícito: backup completo → escrita de 3 faixas na `master.db` real → abrir RB 7.2.18 → keys visíveis em Camelot e Classic, cues/beatgrids/waveforms intactos, sem reanálise, sem alertas → fechar → **restauro do backup** → RB mostra as keys originais. | Restaurar backup imediatamente; documentar; não avançar. |

---

## 4. Fluxo de Dados Completo

### 4.1 Arranque e leitura da biblioteca

```mermaid
sequenceDiagram
    participant UI
    participant Core as Backend Rust
    participant Safe as safety
    participant DB as master.db (só leitura)

    UI->>Core: abrir_biblioteca()
    Core->>Safe: localizar master.db (options.json do Rekordbox, caminho a confirmar na Etapa 0)
    Core->>Safe: detetar versão do Rekordbox (versão do executável instalado)
    Core->>DB: abrir via rbox em modo leitura
    Core->>Safe: comparar esquema com schema-fingerprint-7.2.18.json
    Safe-->>Core: modo = ESCRITA_PERMITIDA ou SÓ_LEITURA (+ motivo)
    Core->>DB: carregar djmdKey (48) e construir mapeamento canónico
    Core->>DB: carregar árvore djmdPlaylist e djmdSongPlaylist (excluir Smart Playlists)
    Core->>DB: carregar djmdContent (ServiceID = 0 apenas)
    Core-->>UI: árvore + vista "Adicionadas recentemente" + modo
```

- **Ler com o Rekordbox aberto:** permitido, mas sobre uma **cópia temporária** do conjunto `master.db`/`-wal`/`-shm` (evita interferir com os locks do Rekordbox e garante uma vista consistente). A escrita continua bloqueada.
- **Árvore:** `djmdPlaylist` fornece pastas e playlists (hierarquia por `ParentID` e ordem por `Seq`); `djmdSongPlaylist` liga playlists a `djmdContent`. Smart Playlists excluídas pela coluna/flag identificada no G2 (**A VALIDAR:** espera-se `Attribute` distinguir playlist / pasta / smart).
- **"Adicionadas recentemente":** ordenação descendente pela coluna de "Date Added" identificada no G2 (candidatas: `StockDate`, `DateCreated`, `created_at` — **A VALIDAR**), com filtro configurável (últimos N dias / últimas N faixas).
- **Faixas excluídas da análise:** `ServiceID != 0`; ficheiro inexistente no disco; extensão fora de `.wav/.aiff/.aif/.flac/.mp3` (outras são mostradas mas marcadas "não suportado no MVP").

### 4.2 Análise em lote

```mermaid
flowchart TD
    A["Seleção do utilizador (playlist, pasta, recentes)"] --> B["Deduplicar por djmdContent.ID"]
    B --> C{"Cache válida?"}
    C -- "sim" --> G["Resultado da cache"]
    C -- "não" --> D["Fila rayon"]
    D --> E["Symphonia: decode para PCM"]
    E --> F["Downmix mono + rubato 22.05 kHz"]
    F --> F2["Seleção de janelas"]
    F2 --> F3["ort: S-KEY em cada janela"]
    F3 --> F4["Agregação + confiança"]
    F4 --> H["Gravar na cache"]
    H --> G
    G --> I["Comparar com KeyID atual"]
    I --> J["Tabela de revisão"]
```

**Pré-processamento e agregação (parâmetros finais definidos na Etapa 0):**
1. Descartar ~10% inicial e final (intros/outros percussivos).
2. Dividir o restante em janelas (duração e sobreposição calibradas no benchmark).
3. Inferência S-KEY por janela → distribuição softmax de 24 classes.
4. Agregação: média das distribuições ponderada pela "clareza" de cada janela (probabilidade máxima ou entropia inversa).
5. **Confiança:** probabilidade agregada da classe vencedora e margem top-1 vs. top-2; guardar também top-3 para a UI.
6. **Ensemble opcional** (só se G5 o justificar): segundo voto `keynet.onnx`; desacordo reduz a confiança.

### 4.3 Paralelismo e desempenho

- Pool `rayon` dimensionado para os núcleos físicos menos 1 (UI responsiva).
- ONNX Runtime configurado com `intra_op_num_threads = 1` por sessão, para não multiplicar threads dentro do pool `rayon`.
- Sessões `ort`: uma por thread do pool (ou pool de sessões), reutilizadas entre faixas; o modelo (~0,33 MB) é carregado uma única vez em memória partilhada. **A VALIDAR (Etapa 1):** semântica exata de `Session::run` (`&self` vs `&mut self`) na versão do `ort` fixada.
- Descodificação em *streaming* por faixa (não manter PCM completo de várias faixas em memória). Memória máxima estimada = nº de workers × PCM mono 22.05 kHz de uma faixa.
- Tarefa longa corre fora da thread de UI; progresso emitido por eventos Tauri (`analise:progresso`, `analise:faixa`); cancelamento cooperativo via *flag* atómica verificada entre faixas e entre janelas.
- **Meta de desempenho (a medir, não garantida):** análise completa das ~4.200 faixas num portátil de 8 núcleos em ordem de dezenas de minutos; reanálises subsequentes quase instantâneas graças à cache.

### 4.4 Cache local de análise

BD SQLite da app em `%APPDATA%\<app>\app.db` (nunca dentro da pasta do Rekordbox).

| Tabela | Conteúdo |
| --- | --- |
| `analysis_cache` | Impressão digital do ficheiro, `model_id` (hash SHA-256 do `.onnx`), versão do pipeline, key resultante (tónica/modo), confiança, margem, top-3, duração analisada, data. |
| `content_link` | `djmdContent.ID` → impressão digital (permite reutilização entre playlists e entre sessões). |
| `write_history` | Por operação de escrita: `operation_id`, `backup_id`, e por faixa `content_id`, `old_key_id`, `new_key_id`, ScaleNames, timestamp. |
| `backups_index` | Espelho do `manifest.json` de cada backup para listagem rápida. |

**Impressão digital do ficheiro (sem ler 4.200 ficheiros inteiros a cada arranque):** caminho normalizado + tamanho + `mtime` + SHA-256 parcial (primeiro e último 1 MiB). A cache é invalidada se a impressão digital, o `model_id` ou a versão do pipeline mudarem. A deduplicação entre playlists é feita por `djmdContent.ID` antes da fila e por impressão digital dentro da cache.

### 4.5 Revisão e pré-seleção

Colunas da tabela de revisão: título, artista, formato, BPM, **Key atual (Camelot)**, **Key nova (Camelot)**, confiança (barra + valor), alternativas top-2/3, key nos Comentários (referência só de leitura, se interpretável), estado, ação.

**Regras de pré-seleção automática** (todas obrigatórias):
1. Key nova ≠ Key atual (comparação **canónica** tónica+modo, não por string — `Am`, `8A` e o alias de `djmdKey` contam como iguais).
2. Confiança ≥ limiar "alto" calibrado no G5.
3. Existe um `KeyID` canónico de destino em `djmdKey` (§5.3).
4. Faixa local (`ServiceID = 0`) e sem erros de análise.

Tudo o resto aparece **desmarcado**: divergências de confiança média/baixa, faixas sem key atual (opcional pré-selecionar por configuração, desligado por omissão), e relações harmonicamente próximas (5ª/relativa) recebem uma etiqueta visual para revisão humana.

**Notação:** Camelot (Alphanumeric, `1A–12B`) por defeito; Classic e Open Key como alternativas na UI. A conversão é feita apenas no `key-core` a partir da representação canónica — a notação de exibição nunca determina o que é escrito na BD.

### 4.6 Escrita e verificação

Detalhado em §6. Resumo: pré-verificações → snapshot com manifesto → escrita transacional mínima (só `KeyID` + colunas do contrato G3) → verificação pós-escrita → registo no histórico → instrução ao utilizador para abrir o Rekordbox.

---

## 5. Modelo de Dados e Mapeamento de Keys

### 5.1 Representação canónica

Internamente cada key é `(tónica: 0–11, modo: maior|menor)`. Desta forma derivam-se Camelot, Open Key e Classic (com política de enharmónicos definida: por omissão bemóis para tonalidades com bemóis, sustenidos para tonalidades com sustenidos, ajustável apenas para exibição).

### 5.2 Saída do modelo

O índice das 24 classes do S-KEY é mapeado para a representação canónica através de uma tabela verificada na Etapa 0 (a ordem das classes do modelo exportado tem de ser confirmada contra o repositório `deezer/skey`; um erro aqui inverte resultados de forma silenciosa — coberto por teste com faixas de key conhecida).

### 5.3 Mapeamento `djmdKey` (48 entradas)

- No arranque, a app lê **todas** as linhas de `djmdKey` e interpreta cada `ScaleName` com um *parser* tolerante (Classic com `#`/`b`, maior/menor, Camelot, Open Key).
- Resultado: para cada key canónica, a lista de `KeyID` que a representam.
- **Escolha do `KeyID` de destino:** a linha marcada como "canónica" na Etapa 0 (a usada pela análise nativa do RB 7.2.18). Se houver várias, escolher a regra documentada em G2; se não houver nenhuma para uma key canónica, a faixa fica **bloqueada para escrita** ("key de destino inexistente em djmdKey").
- **O MVP nunca insere linhas em `djmdKey`.** (Se o G3 mostrar que o Rekordbox cria linhas novas e isso for necessário, fica como decisão explícita para depois do MVP.)
- Linhas `não interpretáveis` são exibidas como "Key atual: desconhecida (`<ScaleName>`)" e nunca são usadas como destino.

---

## 6. Mecanismos de Segurança

### 6.1 Máquina de estados da escrita

```mermaid
stateDiagram-v2
    [*] --> Revisao
    Revisao --> PreVerificacoes: utilizador confirma
    PreVerificacoes --> Bloqueado: falha em qualquer verificação
    Bloqueado --> Revisao: utilizador corrige e repete
    PreVerificacoes --> Snapshot: tudo ok
    Snapshot --> Bloqueado: hash ou integridade da cópia falha
    Snapshot --> Escrita: manifesto validado
    Escrita --> RollbackAuto: erro, rowcount inesperado
    Escrita --> PosVerificacao: COMMIT
    PosVerificacao --> RollbackAuto: integridade diferente de ok ou leitura de verificação diverge
    PosVerificacao --> Concluido: ok
    RollbackAuto --> Bloqueado: restauro verificado
    Concluido --> [*]
```

### 6.2 Pré-verificações (bloqueantes)

| # | Verificação | Implementação prevista |
| --- | --- | --- |
| P1 | Rekordbox fechado | Enumerar processos: `rekordbox.exe` e `rekordboxAgent.exe` (lista completa de processos auxiliares do RB 7.2.18 confirmada na Etapa 0). Se ativos → bloquear com botão "Verificar novamente". **Nunca** terminar processos. |
| P2 | Lock exclusivo | Abrir `master.db` e sidecars existentes com partilha nula no Windows; falha → bloquear e sugerir fechar OneDrive/Dropbox/antivírus que estejam a ler o ficheiro. |
| P3 | Versão e esquema | Versão do RB instalada = 7.2.18 **e** impressão digital do esquema = `schema-fingerprint-7.2.18.json`. Divergência → app em modo só leitura com explicação. |
| P4 | Integridade | `PRAGMA cipher_integrity_check` + `PRAGMA quick_check` = `ok`. |
| P5 | Espaço em disco | Livre ≥ 3 × (tamanho de `master.db` + sidecars) no destino de backup. |
| P6 | Validade dos alvos | Cada `new_key_id` existe em `djmdKey` e é canónico; cada faixa tem `ServiceID = 0`; `KeyID` atual na BD = valor mostrado na revisão (guarda otimista). |
| P7 | Cloud Library Sync | Confirmação explícita do utilizador de que a sincronização está desligada/pausada (deteção automática apenas se a Etapa 0 identificar onde o RB guarda este estado). |

### 6.3 Backup atómico isolado

- Destino: `%APPDATA%\<app>\backups\<UTC-timestamp>_<operation_id>\` — fora da pasta do Rekordbox. A app **nunca** lê, renomeia, apaga ou sobrescreve `master.backup*`.
- Conteúdo: cópia *bit-exact* de `master.db` e de quaisquer `-wal`, `-shm`, `-journal` existentes, feita **antes** de abrir a BD em modo escrita e com o lock P2 ainda ativo (não se faz checkpoint antes do backup, para que o backup seja exatamente o estado original).
- `manifest.json`: `backup_id`, `operation_id`, timestamp UTC, versão do RB, caminho original, lista de ficheiros (`nome`, `tamanho`, `sha256`, `mtime`), resultado de integridade, resumo das alterações previstas (`content_id`, `old_key_id`, `new_key_id`), e — preenchido após a escrita — `post_write_sha256` do conjunto resultante. Campo `pinned` (o primeiro backup de sempre é fixado automaticamente).
- Validação: recalcular SHA-256 da cópia e abrir uma **cópia temporária** do backup para correr `cipher_integrity_check` + `quick_check`. Só depois o estado avança para "Escrita".
- `fsync` dos ficheiros e da pasta antes de marcar o backup como válido.
- Retenção: últimos 20 backups não fixados (configurável); nunca apagar o último backup válido nem os fixados.

### 6.4 Escrita transacional

- Uma única transação (`BEGIN IMMEDIATE` … `COMMIT`) por operação.
- Por faixa: atualizar **apenas** `djmdContent.KeyID` e as colunas de controlo exigidas pelo contrato G3 (`updated_at`, `usn`/`rb_local_usn`/flags e contadores de `agentRegistry` **apenas se** o Rekordbox os altera numa edição manual), com guarda `WHERE ID = ? AND KeyID = <valor antigo>`.
- Qualquer `rowcount ≠ 1`, erro de SQL ou de I/O → `ROLLBACK` e estado "Bloqueado".
- Proibido no código de escrita: `DELETE`, `DROP`, `ALTER`, `INSERT` em qualquer tabela, e qualquer escrita fora de `djmdContent` + colunas do contrato. Esta lista é aplicada por revisão de código e por um teste que inspeciona as instruções emitidas.
- Execução sobre o caminho do `rbox`; se o G4 exigir outra abordagem, a decisão é tomada antes da Etapa 2 (ver §0, G4).

### 6.5 Pós-verificação

1. Reabrir a BD em modo leitura (nova ligação).
2. `cipher_integrity_check` + `quick_check` = `ok`.
3. Reler o `KeyID` de cada faixa alterada e confirmar igualdade com o pretendido; confirmar que o número de linhas de `djmdContent`, `djmdSongPlaylist` e `djmdCue` (ou tabelas de cues identificadas no G2) não mudou.
4. Calcular `post_write_sha256` e gravá-lo no manifesto e no `write_history`.
5. Falha em qualquer passo → restauro automático do backup (procedimento §6.6, modo A) e alerta.

### 6.6 Rollback de 1 clique

O restauro integral de um snapshot apagaria alterações que o utilizador tenha feito no Rekordbox **depois** da escrita (novos cues, playlists, faixas importadas). Por isso o botão "Reverter" escolhe automaticamente o modo seguro:

| Modo | Quando | O que faz |
| --- | --- | --- |
| **A — Restauro integral** | O SHA-256 atual de `master.db` (+ sidecars) = `post_write_sha256` (a BD não mudou desde a nossa escrita). | Pré-verificações P1/P2 → valida hashes e integridade do backup → move o estado atual para `quarantine\pre-rollback-<timestamp>\` (nunca apaga) → copia o backup para o destino → revalida hash e integridade. |
| **B — Reversão inversa** | A BD mudou desde a escrita (o utilizador já abriu o RB). | Novo ciclo completo de escrita segura (com novo backup) que repõe `old_key_id` **apenas** nas faixas cujo `KeyID` atual ainda é o que a app escreveu; faixas alteradas entretanto pelo utilizador são listadas e não tocadas. |

O utilizador vê qual o modo antes de confirmar. O modo A pode ser forçado manualmente a partir do histórico, com aviso explícito de perda de alterações posteriores.

### 6.7 Riscos residuais e mitigação na UI

| Risco | Mitigação |
| --- | --- |
| *Reload Tags* no Rekordbox reverte (mp3/aiff/flac) ou limpa (wav) a key escrita na BD | Aviso pós-escrita persistente; `write_history` permite **reaplicar** as keys da app (novo ciclo seguro) — Etapa 3. |
| Reanálise de Key pelo Rekordbox sobrescreve resultados | Recomendar desativar a análise de Key em `Preferências > Análise` do RB (instrução no ecrã final). |
| Cloud Library Sync sobrescreve localmente | P7 + recomendação de pausar sync; comportamento com sync ativo fica fora do âmbito testado do MVP. |
| Atualização do Rekordbox altera esquema/chave | P3 coloca a app em só leitura até nova validação (repetir Etapa 0 abreviada para a nova versão). |
| Chave SQLCipher | Nunca registada em logs, nunca escrita em ficheiros do repositório; obtenção conforme o mecanismo do `rbox` validado no G1. |

---

## 7. Estrutura de Pastas do Repositório

Nome do projeto provisório: `<app>` (substituir quando for escolhido).

```text
<app>/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                    # cargo fmt/clippy/test, lint+test frontend, build Windows
│   │   └── guard-sensitive-files.yml # rejeita BDs, backups, chaves e áudio em PRs
│   ├── ISSUE_TEMPLATE/
│   └── PULL_REQUEST_TEMPLATE.md
├── .githooks/
│   └── pre-commit                    # mesma verificação do guard, local (ativar com core.hooksPath)
├── docs/
│   ├── 01-motores-key.md
│   ├── 02-rekordbox-integracao.md
│   ├── 03-seguranca-e-formatos.md
│   ├── 04-arquitetura-backend.md
│   ├── adr/                          # registos de decisões (uma decisão por ficheiro)
│   └── etapa0/                       # relatórios agregados da Etapa 0 (sem dados pessoais)
│       ├── schema-7.2.18.md
│       ├── contrato-escrita-7.2.18.md
│       └── benchmark.md
├── etapa0/                           # scripts Python descartáveis (não entram na app)
│   ├── README.md                     # procedimento, regras e gates
│   ├── pyproject.toml
│   ├── scripts/                      # 00_snapshot … 07_live_gate
│   └── data/                         # IGNORADO: snapshots, CSV ground truth, outputs
│       └── .gitkeep
├── models/
│   ├── README.md                     # origem, licença, SHA-256 esperado, ordem das classes
│   ├── skey.onnx                     # MIT, versionado (~0,33 MB)
│   └── checksums.sha256
├── crates/                           # lógica Rust sem dependência de Tauri
│   ├── key-core/                     # representação canónica, Camelot/Open Key/Classic,
│   │                                 # parser de ScaleName, regras de pré-seleção
│   ├── rb-library/                   # wrapper rbox: leitura, árvore, recentes, esquema,
│   │                                 # escrita de KeyID (contrato G3)
│   ├── analysis/                     # Symphonia, rubato, ort, rayon, janelas, agregação
│   ├── app-store/                    # SQLite da app: cache, histórico, índice de backups
│   └── safety/                       # processos, locks, integridade, backup, manifesto,
│                                     # restauro, quarentena
├── src-tauri/                        # crate da aplicação Tauri
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/                 # permissões mínimas do Tauri 2
│   ├── icons/
│   ├── resources/                    # onnxruntime.dll (versão fixada) + skey.onnx copiado no build
│   └── src/
│       ├── main.rs
│       ├── commands/                 # biblioteca, análise, revisão, escrita, histórico
│       ├── events.rs                 # progresso e cancelamento
│       └── state.rs
├── src/                              # frontend React/TypeScript
│   ├── api/                          # wrappers tipados das chamadas Tauri
│   ├── components/                   # árvore, tabela de revisão, diálogos de segurança
│   ├── pages/                        # Biblioteca, Revisão, Histórico, Definições
│   ├── hooks/
│   ├── types/
│   └── main.tsx
├── tests/
│   └── fixtures/                     # APENAS dados sintéticos: BDs geradas, tons
│                                     # sintéticos; nunca BDs reais nem música real
├── Cargo.toml                        # workspace (crates/* + src-tauri)
├── package.json
├── vite.config.ts
├── tsconfig.json
├── .gitignore
├── .gitattributes
├── LICENSE                           # GPL-3.0
├── THIRD_PARTY_LICENSES.md           # rbox, Symphonia, ort/onnxruntime, S-KEY, Tauri, etc.
├── SECURITY.md                       # política de reporte e garantias de segurança da biblioteca
├── CONTRIBUTING.md
└── README.md
```

**Fronteiras entre crates:**
- `key-core` não depende de nada externo além da biblioteca padrão — 100% testável.
- `rb-library` é o **único** crate que conhece `rbox` e `master.db`; expõe uma API de leitura e **uma única** função de escrita que exige um token produzido pelo `safety` (pré-verificações + backup válido), impedindo por tipo qualquer escrita fora do pipeline.
- `analysis` não conhece o Rekordbox; recebe caminhos de ficheiro e devolve distribuições/keys.
- `src-tauri` apenas orquestra e expõe comandos.

---

## 8. Regras Obrigatórias do `.gitignore`

```gitignore
# ============================================================
# 1. Bases de dados do Rekordbox e qualquer SQLite/SQLCipher
# ============================================================
master.db
master.db-*
master.backup*
*.db
*.db-wal
*.db-shm
*.db-journal
*.sqlite
*.sqlite3
*.sqlcipher
exportLibrary.db
*.pdb
options.json
rekordbox*.settings
rekordbox*.xml

# Ficheiros de análise Pioneer/AlphaTheta (ANLZ) e pastas de exportação
PIONEER/
USBANLZ/
ANLZ*.DAT
ANLZ*.EXT
ANLZ*.2EX
*.DAT
*.EXT
*.2EX

# ============================================================
# 2. Backups, quarentena e dados da Etapa 0
# ============================================================
backups/
backup/
quarantine/
snapshots/
etapa0/data/*
!etapa0/data/.gitkeep
etapa0/out/
*.bak
*.backup

# ============================================================
# 3. Chaves, segredos e configuração local
# ============================================================
*.key
*.pem
*key*.txt
*sqlcipher*
.env
.env.*
!.env.example
secrets/
.pyrekordbox/
pyrekordbox*.json

# ============================================================
# 4. Ficheiros de áudio (nunca versionar música)
# ============================================================
*.wav
*.wave
*.aif
*.aiff
*.aifc
*.flac
*.mp3
*.m4a
*.aac
*.alac
*.ogg
*.opus
*.wma
*.mp4

# ============================================================
# 5. Modelos (apenas o S-KEY aprovado é versionado)
# ============================================================
*.onnx
!models/skey.onnx
*.pt
*.pth
*.ckpt
*.safetensors

# ============================================================
# 6. Build, dependências e ambiente
# ============================================================
target/
node_modules/
dist/
src-tauri/gen/
src-tauri/resources/onnxruntime*.dll
.venv/
venv/
__pycache__/
*.pyc
.ipynb_checkpoints/
*.log
logs/
.DS_Store
Thumbs.db
.vscode/*
!.vscode/extensions.json
.idea/

# ============================================================
# 7. Exceções explícitas para fixtures sintéticas
# ============================================================
# Fixtures geradas por script nos testes (nunca dados reais).
!tests/fixtures/**/*.synthetic.db
!tests/fixtures/**/*.synthetic.wav
```

**Notas obrigatórias:**
1. O `.gitignore` **não** protege contra `git add -f` nem remove ficheiros já versionados. Por isso existe o *guard* em `.githooks/pre-commit` e em `.github/workflows/guard-sensitive-files.yml`, que rejeita qualquer ficheiro com extensões das secções 1–5 fora das exceções, qualquer ficheiro cujos primeiros bytes sejam o cabeçalho SQLite (`SQLite format 3`), ficheiros binários grandes sem extensão reconhecida (BDs SQLCipher não têm cabeçalho legível) e padrões de chave hexadecimal longa em ficheiros de texto.
2. As fixtures `*.synthetic.*` são geradas por script nos testes e verificadas pelo *guard* (tamanho máximo e marcador de sintético).
3. A `onnxruntime.dll` é obtida no build a partir de uma versão fixada com SHA-256 verificado, não versionada no Git.
4. As regras `*.DAT`/`*.EXT` são intencionalmente amplas; se algum dia for necessário versionar um ficheiro com estas extensões, usar exceção explícita revista em PR.

---

## 9. Plano de MVP em 3 Etapas (após a Etapa 0)

```mermaid
flowchart LR
    E0["Etapa 0: Validação Python e Gates G1 a G6"] --> E1["Etapa 1: Leitura e análise (só leitura)"]
    E1 --> E2["Etapa 2: Escrita segura e rollback"]
    E2 --> E3["Etapa 3: Endurecimento e release"]
```

### Etapa 1 — Leitura e análise (zero escrita)
- Workspace Rust + Tauri + React; CI com build Windows.
- `rb-library` em modo leitura: localização da BD, deteção de versão, verificação de esquema, cópia temporária para leitura com RB aberto.
- Árvore de pastas/playlists (sem Smart Playlists) e vista "Adicionadas recentemente".
- `key-core` completo com testes (48 aliases reais de `djmdKey` como fixture sintética de esquema).
- `analysis`: Symphonia + rubato + `ort` + `rayon`, janelas e agregação com os parâmetros da Etapa 0; teste de paridade com os resultados Python do benchmark (mesmas faixas → mesmas keys, dentro de tolerância).
- Cache de análise e deduplicação entre playlists.
- Tabela de revisão com Camelot por defeito, confiança, top-3 e pré-seleção — **botão de escrita ausente**.
- **Critério de saída:** a biblioteca de ~4.200 faixas é lida e analisada sem erros não tratados; resultados batem com o benchmark; a app nunca abre `master.db` em modo escrita (verificado por teste).

### Etapa 2 — Escrita segura
- Crate `safety`: P1–P7, snapshot com manifesto SHA-256, validação do backup, quarentena.
- Função única de escrita em `rb-library` protegida por token do `safety`, seguindo o contrato G3.
- Pós-verificação e restauro automático.
- Histórico e rollback de 1 clique (modos A e B).
- Testes: injeção de falhas (erro a meio da transação, disco cheio simulado, lock ocupado, hash corrompido do backup, esquema divergente) sobre BDs sintéticas; teste manual repetindo o G6 através da app.
- **Critério de saída:** todas as falhas injetadas terminam com a BD original bit-exact; G6 repetido com sucesso através da app num lote real pequeno (≤ 20 faixas) e depois no lote completo de divergências de alta confiança.

### Etapa 3 — Endurecimento e release
- Instalador Tauri (NSIS) com `onnxruntime.dll` e `skey.onnx` incluídos e verificados por SHA-256 no arranque.
- Aviso de *Reload Tags* e função "Reaplicar keys da app" a partir do `write_history`.
- Ecrã de diagnóstico (versão RB, estado do esquema, último backup, logs sem dados sensíveis) e exportação de relatório para issues.
- Documentação de utilizador (procedimento recomendado: fechar RB, pausar sync, desativar análise de Key no RB).
- Ensemble `keynet.onnx` apenas se aprovado em G5 e com licença dos pesos confirmada.
- Processo documentado para validar uma nova versão do Rekordbox (Etapa 0 abreviada → novo `schema-fingerprint-<versão>.json`).
- **Critério de saída:** release pública GPL-3.0 com `THIRD_PARTY_LICENSES.md` completo, CI verde e *guard* de ficheiros sensíveis ativo.

---

## 10. Registo de Riscos e Questões em Aberto

| ID | Risco / questão | Impacto | Onde se resolve |
| --- | --- | --- | --- |
| R1 | `rbox` não suporta RB 7.2.18 ou não reproduz o contrato de escrita | Bloqueante para Etapa 2 | G1 / G4 → decisão do projeto |
| R2 | Significado das 48 linhas de `djmdKey` e escolha do `KeyID` canónico | Escrita incorreta ou keys duplicadas na UI do RB | G2 / G3 |
| R3 | Regras de `usn`/`rb_local_usn`/`updated_at`/`agentRegistry` | Alteração ignorada ou revertida pelo RB | G3 / G4 |
| R4 | Precisão do S-KEY em Hard Techno inferior ao esperado | Valor do produto | G5 |
| R5 | Ordem das 24 classes do `skey.onnx` | Resultados sistematicamente errados | Etapa 0 (teste com keys conhecidas) |
| R6 | Cobertura de formatos WAV/AIFF pelo Symphonia | Faixas sem análise | Etapa 1 |
| R7 | Dependências nativas de SQLCipher do `rbox` no Windows | Build/instalador | G1 / Etapa 1 |
| R8 | Coluna exata de "Date Added" e flag de Smart Playlist | Vistas incorretas | G2 |
| R9 | Comportamento com Cloud Library Sync ativo | Reversão silenciosa | Fora do âmbito testado; P7 |
| R10 | Licença dos pesos `MusicalKeyCNN` | Impede redistribuição | Antes de qualquer inclusão |
| R11 | Atualizações futuras do Rekordbox | App passa a só leitura | P3 + processo da Etapa 3 |
