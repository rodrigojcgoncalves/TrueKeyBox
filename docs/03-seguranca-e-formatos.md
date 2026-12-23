# 03 — Metadados de Áudio, Ficheiros `.wav` e Segurança da Base de Dados Rekordbox

> **Âmbito:** Relatório de investigação da Fase 1 (Subagente 3) para o projeto descrito em [briefing-projeto.md](../briefing-projeto.md).
> **Objetivo:** Documentar o mapeamento de tags de tonalidade (*Key*) nos formatos `.wav`, `.mp3`, `.flac` e `.aiff`, analisar os riscos técnicos dos ficheiros `.wav` (no Rekordbox 6/7 e em hardware Pioneer DJ / AlphaTheta), avaliar riscos de corrupção em `master.db` e definir um protocolo inviolável de backup, escrita segura e rollback.

---

## Resumo Executivo

1. **Não escrever tags em `.wav` por omissão.** Segundo o manual oficial do Rekordbox, `.wav` utiliza `RIFF INFO` (que **não** inclui campo standard para tonalidade). Embutir chunks `id3 ` / `ID3 ` em `.wav` não garante leitura consistente de `Key` pelo Rekordbox e pode provocar erros **E-8305 (*Unsupported File Format*)** em hardware CDJ/XDJ se o cabeçalho/chunk ficar malformado.
2. **Estratégia recomendada: Abordagem Híbrida (C) com `.wav` exclusivamente em `master.db`.** Atualizar `KeyID` em `master.db` para **todas** as faixas e, opcionalmente (opt-in configurável), escrever a tag embebida apenas em formatos com suporte standard e maduro (`.mp3` e `.aiff` via `TKEY`; `.flac` via Vorbis Comment `INITIALKEY`).
3. **Risco crítico do *"Reload Tags"*.** Se a tonalidade for atualizada apenas em `master.db` e o utilizador executar *"Reload Tags"* no Rekordbox:
   - Em `.mp3`, `.aiff` e `.flac`, o Rekordbox sobrescreve o campo `Key` em `master.db` com o valor da tag do ficheiro (revertendo a alteração se o ficheiro não tiver sido atualizado).
   - Em `.wav` (sem tag de *Key* standard), o *"Reload Tags"* pode **esvaziar/apagar** a tonalidade em `master.db`.
4. **Alterar apenas `KeyID` em `master.db` é seguro para cues, beatgrids e waveforms.** Estes dados pesados vivem nos ficheiros `ANLZ` (`PIONEER/USBANLZ`: `.DAT`, `.EXT`, `.2EX`) ou em tabelas próprias de cues; não há evidência de que alterar `djmdContent.KeyID` (sem tocar em caminhos ou disparar reanálise) invalide `ANLZ`.
5. **Nunca tocar em `master.db` com o Rekordbox ou `rekordboxAgent` ativos.** O modo SQLite/SQLCipher WAL (`master.db-wal`, `master.db-shm`) exige bloqueio estrito por deteção de processos, lock exclusivo, checkpoint/backup atómico com manifesto **SHA-256**, validação `PRAGMA cipher_integrity_check` + `quick_check`/`integrity_check`, dry-run com diff por faixa e rollback verificável com um clique.

---

## 1. Formatos de Metadados de Áudio e Tags de Key

### 1.1 Mapeamento de tags por formato (`.mp3`, `.aiff`, `.flac`, `.wav`)

De acordo com o manual oficial do Rekordbox (`rekordbox.com`), os metadados suportados por formato são: ID3 (`v1`, `v1.1`, `v2.2.0`, `v2.3.0`, `v2.4.0`) em **MP3** e **AIFF**, **Vorbis Comment** em **FLAC**, meta tags em **M4A** e **RIFF INFO** em **WAV**.

| Formato | Contentor / Padrão de Metadados | Tag/Frame de Key Standard | Alternativas / Custom | Suporte do Rekordbox 6/7 (Leitura de Key) | Observações Técnicas |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`.mp3`** | ID3v2 (`v2.3.0` / `v2.4.0`) | **`TKEY`** (*Initial key*) | `TXXX` com descrição `INITIALKEY` (não standard para a spec ID3) | **Suportado nativamente** via `TKEY`. | Segundo a spec `id3.org` (v2.3 e v2.4), `TKEY` tem comprimento máximo de **3 caracteres** (`A`–`G`, `#`/`b`, `m`, ex.: `Am`, `Dbm`). Códigos Camelot (`1A`–`12B`) cabem em 3 chars, mas desviam da notação musical definida pela spec. |
| **`.aiff`** | IFF com chunk **`ID3 `** (ID3v2) | **`TKEY`** (*Initial key*) | `TXXX` (ex.: `INITIALKEY`) | **Suportado nativamente** via `TKEY`. | Alternativa *lossless* descomprimida recomendada face ao `.wav` quando se pretende portabilidade de tags e capas (`APIC`). |
| **`.flac`** | Vorbis Comments (bloco de metadados FLAC) | **`INITIALKEY`** (amplamente adotada) | **`KEY`** (usada por algumas ferramentas) | **Suportado** via Vorbis Comments (`INITIALKEY` / `KEY`). | FLAC não usa ID3 como standard (embora existam ficheiros raros com ID3v2 injetado). `INITIALKEY` é o nome canónico usado em mapeamentos cruzados (ex.: Mutagen, Mp3tag, Picard) e pelo Rekordbox. |
| **`.wav`** | `RIFF INFO` (sub-chunks dentro de `LIST`/`INFO`) **ou** chunk `id3 ` / `ID3 ` embebido | **Nenhuma** em `RIFF INFO` | Chunk **`id3 `** ou **`ID3 `** contendo um payload ID3v2 com `TKEY` | **Não suportado de forma fiável / ausente em `RIFF INFO`.** | Os campos `RIFF INFO` oficialmente mapeados pelo Rekordbox são apenas: `INAM` (Título), `IART` (Artista), `IPRD` (Álbum/Produto), `ICMT` (Comentário) e `IGNR` (Género). |

#### Nota sobre ID3v2.3 vs. ID3v2.4 e `TXXX`

- **ID3v2.3 vs. ID3v2.4:** Embora o manual oficial do Rekordbox liste suporte tanto para `ID3v2.3.0` como `ID3v2.4.0`, a comunidade e guias de compatibilidade apontam que **ID3v2.3** costuma ser mais seguro em ecossistemas Pioneer com hardware legado (ex.: diferença em frames como `TYER` em v2.3 vs. `TDRC` em v2.4).
- **`TXXX` (User Defined Text Information Frame):** Na especificação ID3v2 (`id3.org`), `TXXX` existe para metadados personalizados (par descrição + valor). Não substitui `TKEY` no Rekordbox/CDJ; ferramentas de tagging costumam utilizá-lo apenas para campos extra (como nível de energia do Mixed in Key) ou para contornar limitações de comprimento de `TKEY`.
- **FLAC (`INITIALKEY` vs. `KEY`):** A escrita deve priorizar **`INITIALKEY`** (maiúsculas). Se um ficheiro já contiver `KEY` legado, deve ser preservado ou reconciliado explicitamente para evitar divergências entre leitores. *Nota: não foi encontrada documentação oficial da AlphaTheta que detalhe a ordem exata de precedência interna entre `INITIALKEY` e `KEY` no Rekordbox 7 — validar empiricamente na Fase 2 com ficheiros de teste.*

---

### 1.2 Bibliotecas ativas no GitHub (leitura/escrita de tags e BD)

Todas as URLs, licenças e versões abaixo foram verificadas diretamente nas páginas dos projetos/registos à data desta investigação (dezembro de 2026).

| Repositório (`owner/repo`) | URL | Linguagem | Licença | Última versão verificada | Leitura / Escrita | Suporte relevante (WAV, AIFF, FLAC, MP3, RF64) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`quodlibet/mutagen`** | https://github.com/quodlibet/mutagen | Python (3.10+) | `GPL-2.0-or-later` | `release-1.48.1` (jun. 2026) | **Leitura e Escrita** | Sem dependências externas. Suporta ID3 (`TKEY`), Vorbis Comments (`initialkey`), AIFF e WAV (`mutagen.wave.WAVE` via `_iff.py`, inserindo chunk `'id3'`). **RF64:** suporte completo ainda em aberto/pedido (issue #730). |
| **`Serial-ATA/lofty-rs`** | https://github.com/Serial-ATA/lofty-rs | Rust | Dual `MIT` / `Apache-2.0` | `v0.25.5` (out. 2026) / `v0.26.0` (docs.rs) | **Leitura e Escrita** | Suporta MP3 (ID3v1/v2, APE), AIFF (ID3v2, Text Chunks), FLAC (Vorbis Comments; ID3v2 apenas *read-only*), WAV (ID3v2 e `RIFF INFO`). Melhorias recentes em cálculo de *padding* `JUNK` e tamanhos de *stream* em WAV/AIFF. **RF64:** não confirmado/ausente no suporte nativo. |
| **`taglib/taglib`** | https://github.com/taglib/taglib | C++ (com bindings C) | Dual `LGPL-2.1-or-later` / `MPL` | `2.3.2` (set. 2026) | **Leitura e Escrita** | Suporta ID3v2 (MP3, AIFF e WAV via chunk `"id3 "`), FLAC (Vorbis Comments + blocos BEXT/iXML), WAV (INFO/BEXT/iXML). **RF64/BW64:** suporte nativo a extensões 64-bit adicionado na série `2.3+`. |
| **`pdeljanov/Symphonia`** | https://github.com/pdeljanov/Symphonia | Rust | `MPL-2.0` | Ativo (crate Rust) | **Apenas Leitura** | Descodificação de áudio e parsing *read-only* de metadados (ID3v1/v2, Vorbis Comments, APEv2, MP4). **Não** escreve nem edita tags (para escrita em Rust usar `lofty-rs`). |
| **`supermihi/pytaglib`** *(wrapper)* | https://github.com/supermihi/pytaglib | Python → TagLib | `GPL-3.0` | `v3.2.0` (fev. 2026) | **Leitura e Escrita** | Expõe TagLib em Python, herdando a robustez do TagLib (e exigindo atenção à compatibilidade de licença GPL-3.0). |

> **Nota de licenciamento para o arquiteto (Fase 2):** Se o projeto for distribuído como software fechado/comercial ou proprietário, **`Serial-ATA/lofty-rs` (`MIT`/`Apache-2.0`)** e **`taglib/taglib` (`LGPL-2.1-or-later`/`MPL`, ligação dinâmica)** têm implicações de copyleft muito mais flexíveis do que **`quodlibet/mutagen` (`GPL-2.0-or-later`)** ou **`supermihi/pytaglib` (`GPL-3.0`)**. O mesmo critério aplica-se às bibliotecas de Rekordbox referidas pelo Agente 2: **`dylanljones/pyrekordbox`** (https://github.com/dylanljones/pyrekordbox, **`MIT`**) vs. o sucessor **`dylanljones/rbox`** (https://github.com/dylanljones/rbox, **`GPL-3.0`**, `v0.3.2`).

---

## 2. O Problema dos Ficheiros `.wav` em Profundidade

### 2.1 Como o Rekordbox 6 e 7 lida com `.wav` vs. `.mp3`, `.flac` e `.aiff`

O formato WAV (Microsoft RIFF/WAVE) foi desenhado originalmente para áudio PCM simples, sem uma especificação nativa e universal para metadados de DJ (como `Key`, `BPM` ou capa de álbum).

- Segundo a documentação oficial do Rekordbox (`rekordbox.com`), o suporte a tags em `.wav` restringe-se a **`RIFF INFO`**: `INAM`, `IART`, `IPRD`, `ICMT` e `IGNR`.
- Não existe campo `RIFF INFO` standard para tonalidade (*Key*).
- Embora editores de tags (Mp3tag, TagLib, Mutagen, etc.) consigam injetar um chunk ID3v2 dentro do contentor RIFF de um ficheiro `.wav`, o Rekordbox **não lê tags de *Key* em `.wav` de forma fiável** (deixando frequentemente a coluna `Key` em branco na importação e dependendo da sua própria análise interna ou de atualização direta em `master.db`).
- Em contraste, **`.mp3`** e **`.aiff`** usam `ID3v2` (`TKEY`) nativamente, e **`.flac`** usa Vorbis Comments (`INITIALKEY` / `KEY`), sendo lidos pelo Rekordbox tanto na importação como no *"Reload Tags"*.

> **Recomendação prática aos utilizadores:** A app deve suportar `.wav` sem quebrar, mas pode informar (de forma não intrusiva) que **`.aiff`** oferece áudio *lossless* descomprimido equivalente ao `.wav` com suporte nativo e seguro a ID3v2 (`TKEY`).

---

### 2.2 Riscos técnicos de modificar cabeçalhos/chunks de `.wav`

Alterar bytes diretamente num ficheiro `.wav` para injetar ou editar um chunk ID3 é uma das operações mais propensas a corrupção silenciosa no ecossistema de áudio:

1. **Alinhamento par obrigatório (*RIFF Word Boundary*):**
   - A especificação Microsoft RIFF exige que **todos os chunks comecem num offset de byte par** (múltiplo de 2 bytes).
   - Se o payload de um chunk (por exemplo `id3 `, `LIST` ou `data`) tiver um número **ímpar** de bytes, o escritor tem de anexar um **byte nulo de padding (`0x00`)** no fim do chunk.
   - O campo de tamanho (4 bytes) no cabeçalho do chunk indica apenas o tamanho **real** do payload (excluindo o byte de padding). Um parser ou escritor que ignore esta regra desalinhará todos os chunks seguintes, corrompendo a leitura do ficheiro.
2. **Inconsistência `id3 ` (minúsculas) vs. `ID3 ` (maiúsculas):**
   - O FourCC (identificador de 4 bytes ASCII) para chunks ID3 embebidos em WAV varia entre ferramentas: umas escrevem **`id3 `** (com espaço à direita, ex.: `taglib` e `mutagen`), enquanto outras escrevem **`ID3 `** (maiúsculas).
   - Dentro desse chunk começa o cabeçalho ID3v2 standard de 10 bytes (iniciado por `ID3`).
   - Editores que não verifiquem ambas as variantes podem **duplicar** o chunk ID3 ou falhar ao ler/remover o antigo, confundindo leitores estritos.
3. **Ficheiros grandes RF64 (> 4 GB):**
   - O formato RIFF clássico usa inteiros sem sinal de **32 bits** para o tamanho do ficheiro e de cada sub-chunk, impondo um limite rígido de **`2³² - 1` = 4.294.967.295 bytes (~4 GB)** (ligeiramente menos para o payload PCM devido ao cabeçalho RIFF/WAVE de 8–12 bytes).
   - Ultrapassar este limite num RIFF standard causa *rollover* de inteiro de 32 bits, podendo fazer um escritor sobrescrever dados PCM de áudio ou gerar offsets inválidos.
   - Ficheiros > 4 GB (ex.: gravações de sets longos de Hard Techno) utilizam **RF64** (EBU Tech 3306), substituindo o cabeçalho `RIFF` por `RF64` e inserindo um chunk **`ds64`** com tamanhos de 64 bits. Bibliotecas como **`mutagen`** e **`lofty-rs`** ainda não apresentam suporte completo confirmado a RF64 — apenas **`taglib` 2.3+** adicionou suporte explícito a RF64/BW64.
4. **Truncagem ou corrupção de `fmt ` / `data`:**
   - Modificar/redimensionar um chunk no início do ficheiro (antes de `data`) obriga a reescrever o ficheiro inteiro e atualizar o tamanho total no cabeçalho `RIFF`. Uma falha de I/O, falta de espaço em disco ou erro de cálculo no chunk `JUNK`/padding pode truncar o chunk `data` ou corromper o `fmt `, tornando a faixa irrecuperável sem backup.
5. **Compatibilidade com hardware Pioneer / AlphaTheta (CDJ-2000NXS2, CDJ-3000, XDJ-XZ):**
   - Ao contrário do Rekordbox no computador (que usa descodificadores de software permissivos), o sistema operativo embebido nos leitores físicos faz validação estrita dos cabeçalhos WAV antes da reprodução.
   - Ficheiros que desviam da estrutura linear PCM esperada (`RIFF` → `fmt ` → `data`) podem disparar o erro **`E-8305` (*Unsupported File Format*)**. Causas documentadas para `E-8305` em `.wav` incluem:
     - Chunks de metadados ID3 / `iXML` corrompidos, demasiado grandes ou em posição inesperada (que quebram o cálculo de offset do player).
     - Ficheiros **RF64** (`ds64`) — **não suportados oficialmente** por CDJs/XDJs.
     - Formato `WAVE_FORMAT_EXTENSIBLE (0xFFFE)` (comum em downloads do Bandcamp ou certas conversões FFmpeg) em vez de PCM standard (`0x0001`).
     - WAV de **32-bit float** (players suportam PCM de **16-bit e 24-bit**), sample rates fora de **44.1 kHz / 48 kHz** ou áudio multicanal (> 2 canais).
   - *Nota de rigor:* O grau exato de tolerância a chunks `id3 ` bem formados pode variar entre modelos e versões de firmware (não se confirmaram matrizes oficiais por versão de firmware nesta pesquisa). Por segurança, a regra para hardware Pioneer é **não modificar ficheiros `.wav`**.

---

### 2.3 Comparação técnica: Estratégias de escrita (A vs. B vs. C)

| Critério | (A) Apenas tags dos ficheiros de áudio | (B) Exclusivamente `master.db` | (C) Abordagem Híbrida (**Recomendada**) |
| :--- | :--- | :--- | :--- |
| **Suporte a `.wav`** | **Péssimo / Perigoso.** `RIFF INFO` não tem Key; `id3 ` não é lido de forma fiável pelo RB e arrisca erro `E-8305` em CDJs e corrupção do ficheiro. | **Excelente.** Funciona de forma idêntica para `.wav`, `.mp3`, `.flac` e `.aiff`. | **Excelente.** `.wav` é atualizado **apenas** em `master.db` (zero modificação de bytes no áudio). |
| **Esforço manual no Rekordbox** | Alto: obriga a executar *"Reload Tags"* em lote no Rekordbox. | Zero: abre o Rekordbox e as keys já lá estão. | Zero: abre o Rekordbox e as keys já lá estão. |
| **Sobrevive a *"Reload Tags"*** | Sim (em `.mp3`/`.aiff`/`.flac`). | **Não!** Reverte `.mp3`/`.aiff`/`.flac` e pode **apagar** `.wav`. | **Sim** para `.mp3`/`.aiff`/`.flac` (quando a escrita em tags estiver ativa). Em `.wav`, o risco de *"Reload Tags"* mantém-se e deve ser sinalizado na UI. |
| **Portabilidade (Serato, Traktor, reimportação)** | Alta (exceto `.wav`). | Nenhuma (fica apenas na BD do RB). | Alta para `.mp3`/`.aiff`/`.flac`; limitada ao RB para `.wav`. |
| **Risco para os ficheiros de áudio originais** | **Alto** (em `.wav` e em caso de falha durante escrita). | **Zero** (áudio permanece *bit-exact* e imutável). | **Baixo e controlado** (escrita atómica opcional apenas em formatos seguros, nunca `.wav` por omissão). |
| **Risco para `master.db`** | Zero (se não tocar na BD). | Médio/Alto (se não seguir o protocolo de segurança da Secção 4). | Médio/Alto (mitigado pelo protocolo rigoroso da Secção 4). |
| **Velocidade em lote** | Lenta para ficheiros grandes (reescrita de ficheiros sem padding suficiente). | **Muito rápida** (apenas `UPDATE` SQL numa transação). | Rápida por omissão; opcionalmente mais lenta quando ativada a escrita de tags. |
| **Alinhamento com o Briefing** | Não cumpre (`.wav` e *"sem intervenção manual"*). | Cumpre MVP de forma mais simples e segura. | **Cumpre todos os requisitos**, permitindo MVP = (B) e evolução natural = (C). |

> **Conclusão para a Fase 2:** O **MVP** pode arrancar exclusivamente com **(B) `master.db`** (risco zero para os ficheiros de áudio e cobertura total de `.wav`), expondo na etapa seguinte a opção *opt-in* da estratégia **(C) Híbrida** para escrever `TKEY` (`.mp3`/`.aiff`) e `INITIALKEY` (`.flac`), mantendo **`.wav` em modo *read-only* no disco por omissão**.

---

### 2.4 Caso crítico: o que acontece ao executar *"Reload Tags"* no Rekordbox

No Rekordbox, a ação **"Reload Tags"** (ou o botão de recarregar no painel Info) força a releitura dos metadados diretamente do ficheiro no disco e **sobrescreve** os campos correspondentes em `master.db` (Título, Artista, Álbum, Género, Comentários, Key, etc.).

- **Efeito em cues e beatgrids:** Hot cues, memory cues, loops e beatgrids vivem em `master.db` e nos ficheiros `ANLZ` — **não** em tags de áudio. Executar *"Reload Tags"* **não apaga** cues nem beatgrids, mas pode sobrescrever metadados de texto e a `Key` (e interagir de forma indesejada com BPM escrito em tags).
- **Se apenas `master.db` foi atualizado e o utilizador correr *"Reload Tags"*:**
  - **`.mp3` e `.aiff`:** O Rekordbox lê o frame `TKEY` do ficheiro e **sobrescreve `master.db`**. Se o ficheiro tinha a key antiga (ou vazia), a nova key é perdida/revertida.
  - **`.flac`:** O mesmo ocorre a partir do Vorbis Comment (`INITIALKEY` / `KEY`).
  - **`.wav`:** Como os ficheiros `.wav` normalmente não têm tag de *Key* standard reconhecida pelo Rekordbox, ao recarregar tags o Rekordbox pode **apagar/limpar o campo `Key` em `master.db`**, deixando-o em branco. *(Nota: o comportamento exato caso um `.wav` contenha um chunk `id3 ` de terceiros não é documentado oficialmente para todas as sub-versões 6.x/7.x — testar empiricamente na Fase 2.)*
- **Mitigação obrigatória na app:**
  1. Na opção **(B)**, apresentar aviso explícito na UI/pós-gravação: *"Não execute 'Reload Tags' no Rekordbox em faixas atualizadas apenas na base de dados (especialmente `.wav`)."*
  2. Guardar um histórico/snapshot das keys aplicadas pela app para permitir **reaplicação rápida** (1 clique) caso o utilizador execute acidentalmente *"Reload Tags"* ou reanalise a biblioteca no Rekordbox.
  3. Na opção **(C)**, sincronizar `TKEY` (`.mp3`/`.aiff`) e `INITIALKEY` (`.flac`) para que *"Reload Tags"* se torne inofensivo nestes formatos.

---

## 3. Riscos de Corrupção da Base de Dados do Rekordbox e Segurança

### 3.1 Processos ativos e ficheiros auxiliares SQLite/SQLCipher WAL

No Rekordbox 6 e 7, a base de dados principal (`master.db`) é um ficheiro **SQLite encriptado com SQLCipher**, localizado normalmente em:
- **Windows:** `%APPDATA%\Pioneer\rekordbox\`
- **macOS:** `~/Library/Pioneer/rekordbox/` (ou em drive externa, ex.: `Pioneer/Master/`, se configurada pelo utilizador)

Os processos a monitorizar antes de qualquer operação de escrita:
- **Windows:** `rekordbox.exe` e `rekordboxAgent.exe`
- **macOS:** `rekordbox` e `rekordboxAgent`

> **Aviso crítico:** A documentação oficial da AlphaTheta/Pioneer DJ recomenda explicitamente **não terminar à força (`kill -9` / Task Manager) o processo `rekordboxAgent`** enquanto o Rekordbox está em uso. A nossa aplicação **nunca** deve matar processos à força — deve **recusar a escrita** e instruir o utilizador a fechar o Rekordbox normalmente (e aguardar alguns segundos até `rekordboxAgent` libertar os ficheiros). *(Nota: confirmar em testes práticos no Windows e macOS se existem outros processos auxiliares em versões recentes do Rekordbox 7, como helpers Electron/WebView.)*

Principais modos de falha ao tocar em `master.db` com processos abertos:

| Risco | Mecanismo técnico | Consequência possível |
| :--- | :--- | :--- |
| **Dessincronização / Corrupção WAL** | Em modo **WAL (*Write-Ahead Logging*)**, transações recentes residem em **`master.db-wal`** e o índice de memória partilhada em **`master.db-shm`**. Escrever ou copiar apenas `master.db` sem checkpoint/consistência ignora ou conflita com frames em `master.db-wal`. | Erro de corrupção SQLite/SQLCipher, perda das últimas alterações feitas no Rekordbox ou falha ao abrir a biblioteca. |
| **Sobrescritas silenciosas ao fechar** | O Rekordbox mantém estado em memória e faz flush/finalização de transações (além de rodar backups internos) quando encerra. Alterações feitas externamente em paralelo podem ser sobrescritas ou colidir com o shutdown. | As keys atualizadas desaparecem ao reabrir, ou a BD fica inconsistente. |
| **Locks de ficheiro (Windows / macOS)** | Locks exclusivos ou partilhados mantidos pelo `rekordbox` ou `rekordboxAgent` (principalmente no Windows, onde handles abertos bloqueiam inclusive renomeações/substituições atómicas). | Exceções `database is locked`, `PermissionError` ou substituições parciais durante rollback. |
| **BD vazia / drive externa** | Se o utilizador usa biblioteca em drive externa e esta está desmontada, o Rekordbox pode criar um `master.db` vazio por omissão. Escrever sobre uma BD errada (ou vazia) mascara o problema. | Confusão de bibliotecas ou rotação indesejada dos backups internos sobre uma BD vazia. |

---

### 3.2 Conflitos com Cloud Library Sync (`usn`, `rb_local_usn`, `rb_local_synced`)

A tabela principal de faixas `djmdContent` em `master.db` inclui colunas internas de controlo de alterações e sincronização usadas pelo **Cloud Library Sync** e por agentes locais:
- **`usn`**: *Update Sequence Number* (estado/sequência global ou do servidor).
- **`rb_local_usn`**: contador sequencial de alterações locais.
- **`rb_local_synced`**: indicador de sincronização local (ex.: `0` para alterações pendentes de envio, `1` para sincronizado).

**Risco real:** Se a app alterar `KeyID` diretamente em `master.db` sem atualizar corretamente o *bookkeeping* esperado pelo Rekordbox (ex.: `rb_local_usn`, `rb_local_synced`, `updated_at` e eventual contador máximo), podem ocorrer dois problemas para utilizadores com **Cloud Library Sync** ativo:
1. O cliente cloud pode **não detetar** a alteração local e não a propagar para outros dispositivos.
2. Numa sincronização seguinte, o estado remoto da cloud pode **sobrescrever silenciosamente** as keys atualizadas localmente.

> **Estado de verificação:** Não foi encontrada API pública pronta em `dylanljones/pyrekordbox` (ex.: `increment_local_usn` / `get_next_usn`) para gerir automaticamente `usn` / `rb_local_usn` / `agentMaxUsn`. O arquiteto da Fase 2 deve investigar o esquema real do `master.db` (e a tabela de registo de USN, se aplicável) com testes controlados em modo local **e** com Cloud Library Sync ativo (ou avisar claramente o utilizador caso Cloud Sync esteja detetado/ativo).

---

### 3.3 Relação com ficheiros `ANLZ` (`PIONEER/USBANLZ`)

O Rekordbox separa metadados estruturados (`master.db`) dos dados binários pesados de análise (`USBANLZ` / `ANLZ`, ficheiros `.DAT`, `.EXT` e `.2EX`, big-endian iniciados por cabeçalho `PMAI`):

| Ficheiro / Secção | Conteúdo armazenado | Afetado por alterar `KeyID` em `master.db`? |
| :--- | :--- | :--- |
| **`master.db` → `djmdContent.KeyID` + `djmdKey`** | Relação da faixa com a tabela de tonalidades (`KeyID = 0` se não analisada; `ScaleName` em `djmdKey`). | **Sim** (é exatamente o campo alvo). |
| **`ANLZ` → `PPTH`** | Caminho/URI do ficheiro de áudio original. | **Não.** |
| **`ANLZ` → `PVBR`** | Tabela de seek para áudio VBR. | **Não.** |
| **`ANLZ` → `PQTZ` / `PQT2`** | **Beatgrid** e mapa de tempo (BPM/beats/compassos). | **Não.** |
| **`ANLZ` → `PCOB` / `PCO2`** | **Cue points**, hot cues, memory cues e loops. | **Não.** |
| **`ANLZ` → `PWAV`, `PWV2`–`PWV7` (`PWVC`)** | **Waveforms** overview, detalhadas e multi-banda (3-band color em `.EXT`/`.2EX`). | **Não.** |
| **`ANLZ` → `PSSI`** | Estrutura musical / frases (Intro, Verse, Chorus, etc.). | **Não.** |

**O que efetivamente provoca reanálise indesejada ou perda de dados:**
1. **Alterar caminhos de ficheiro (`FolderPath`) ou extensões** sem usar a ferramenta nativa *Relocate* do Rekordbox (quebra o elo entre `master.db`, áudio e `ANLZ`).
2. **Corromper ou apagar** ficheiros `.DAT`/`.EXT`/`.2EX` ou alterar a coluna `AnalysisDataPath`.
3. **Executar *"Analyze Track"* manualmente** no Rekordbox (sem *Analysis Lock* ativo): sobrescreve os ficheiros `ANLZ` (recriando beatgrids e waveforms). Cues de utilizador geralmente permanecem em `master.db`, mas podem ficar desalinhados ou afetados por *Cue Analysis* automático ou mudanças de versão de encoder/grid.
4. **Gravar um `KeyID` inválido** (inexistente em `djmdKey`), quebrando integridade referencial lógica na UI do Rekordbox.

---

## 4. Protocolo Concreto de Backup, Segurança e Rollback

Estes requisitos são **invioláveis** antes de qualquer mutação na biblioteca ou em ficheiros de áudio.

### 4.1 Verificações pré-escrita (bloqueantes)

1. **Deteção de processos ativos (hard-block):**
   - Windows: verificar lista de processos para `rekordbox.exe` e `rekordboxAgent.exe`.
   - macOS: verificar `rekordbox` e `rekordboxAgent`.
   - Se **qualquer um** estiver ativo, bloquear a escrita imediatamente (com botão *"Verificar novamente"*). Não matar processos automaticamente.
2. **Verificação de lock exclusivo no ficheiro:**
   - Tentar abrir `master.db` (e sidecars existentes `-wal`, `-shm`, `-journal`) com acesso exclusivo / não-partilhado antes de copiar ou modificar. Se falhar, abortar com mensagem clara (ex.: outro software de backup/sync como OneDrive/iCloud/Dropbox pode estar a ler/bloquear o ficheiro).
3. **Validação de integridade da BD antes da escrita (SQLCipher):**
   - Desencriptar com a chave local e executar:
     ```sql
     PRAGMA cipher_integrity_check;
     PRAGMA quick_check;
     ```
   - Para operações em lote grandes (ou modo de segurança máximo), usar `PRAGMA integrity_check;` completo. Se o resultado não for `ok`, **abortar imediatamente** — nunca escrever numa BD já degradada.
4. **Validação de espaço em disco:**
   - Verificar espaço livre no destino do backup (e no disco do `master.db` / ficheiros de áudio no modo híbrido). Exigir folga mínima segura (ex.: pelo menos `3×` o tamanho somado de `master.db` + `-wal` + `-shm`, mais espaço extra para ficheiro temporário se houver reescrita de tags).
5. **Validação da chave alvo (`KeyID`):**
   - Carregar a tabela `djmdKey` dinamicamente a partir da própria `master.db` (sem assumir IDs *hardcoded* entre Rekordbox 6 e 7) e confirmar que cada novo `KeyID` existe.

---

### 4.2 Backup atómico antes de qualquer mutação

#### Interação com os backups internos do Rekordbox
O próprio Rekordbox mantém 3 backups rotativos na mesma pasta de `master.db`:
- `master.backup.db`
- `master.backup2.db`
- `master.backup3.db`

**Regra inviolável:** A nossa app **nunca** deve apagar, renomear ou sobrescrever `master.backup*.db`. Os nossos backups ficam numa **pasta própria e isolada** (ex.: `<app_data>/backups/<timestamp_utc>/`).

#### Procedimento de snapshot consistente
1. Com os processos do Rekordbox confirmados fechados e lock exclusivo adquirido:
   - Se existirem `master.db-wal` / `master.db-shm` (ou `master.db-journal`), **executar primeiro** `PRAGMA wal_checkpoint(FULL);` para consolidar todos os frames pendentes em `master.db` — **ou**, caso se opte por não tocar no WAL antes do backup, copiar `master.db`, `master.db-wal`, `master.db-shm` (e `master.db-journal`, se presente) em conjunto para dentro da pasta de snapshot.
   - *Alternativa ainda mais robusta antes de copiar multi-ficheiro:* abrir uma conexão SQLCipher e manter `BEGIN IMMEDIATE;` aberto enquanto copia `master.db`, `-wal` e `-shm` (evitando alterações concorrentes de terceiros).
2. Calcular **SHA-256** de cada ficheiro copiado e comparar com o ficheiro original.
3. Fazer `fsync`/flush ao disco antes de marcar o backup como concluído.
4. Gravar um ficheiro **`manifest.json`** na pasta do backup contendo:
   - `backup_id` e `timestamp_utc` (ISO-8601)
   - `rekordbox_version` (6.x / 7.x, se detetável) e caminho original da diretoria `master.db`
   - Lista de ficheiros copiados (`nome`, `size_bytes`, `sha256`, `mtime`)
   - Resumo da operação prevista (n.º de faixas a alterar, estratégia `db_only` vs. `hybrid`, lista de alterações `track_id`, `old_key_id`, `new_key_id`, `file_path`, e para tags alteradas em modo híbrido: valor anterior de `TKEY`/`INITIALKEY`)
   - Resultado de `cipher_integrity_check` e `quick_check` do snapshot
   - Flag `pinned: false` (o primeiro backup de sempre ou backups marcados pelo utilizador devem ter `pinned: true` para nunca serem apagados na rotação)

---

### 4.3 Execução transacional e estratégia *Dry-Run* / *Diff Preview*

#### *Dry-Run* e pré-visualização obrigatória
Antes de qualquer escrita, a app executa uma simulação completa em memória/leitura e apresenta ao utilizador uma tabela de *diff* por faixa:
- **Identificação:** Título, Artista, Formato (`.wav`, `.mp3`, `.flac`, `.aiff`), Caminho.
- **Estado:** `Key atual` (em `master.db` e na tag do ficheiro, se aplicável) → `Key nova` (notação clássica e Camelot).
- **Ação prevista:** `Apenas master.db`, `master.db + tag TKEY`, `master.db + tag INITIALKEY`, `Ignorar (já igual)` ou `Ignorar (erro/confiança baixa)`.
- **Avisos por faixa:** ex.: badge para `.wav` (*"Apenas BD — não executar Reload Tags"*), badge para `Analysis Lock` (se aplicável), badge caso a tag existente no ficheiro divirja de `master.db`.

#### Escrita transacional em `master.db`
```sql
PRAGMA key = '<chave_local>';
BEGIN IMMEDIATE;

-- Apenas UPDATE parametrizado às colunas necessárias (sem DELETE/DROP/ALTER)
UPDATE djmdContent
SET KeyID = ?,
    updated_at = ?
    -- + bookkeeping de usn/rb_local_usn/rb_local_synced após validação na Fase 2
WHERE ID = ? AND KeyID = ?;  -- guarda otimista: garante que o valor não mudou entretanto

-- Verificar rowcount exato == 1 por faixa esperada; caso contrário, ROLLBACK!
COMMIT;
```
- **Rollback automático em exceção:** Qualquer erro de SQL, divergência de `rowcount` ou falha de I/O dispara `ROLLBACK;` imediato.
- **Validação pós-escrita obrigatória:** Após `COMMIT;` (e opcionalmente `PRAGMA wal_checkpoint(TRUNCATE);`), reexecutar:
  ```sql
  PRAGMA cipher_integrity_check;
  PRAGMA quick_check; -- ou integrity_check em modo estrito
  ```
  Se a validação pós-escrita falhar, **disparar automaticamente o procedimento de rollback** a partir do backup recém-criado e alertar o utilizador.

#### Escrita atómica de tags (apenas modo híbrido opcional: `.mp3`, `.aiff`, `.flac`)
1. Nunca escrever diretamente sobre o ficheiro original sem staging.
2. Copiar para um ficheiro temporário **no mesmo diretório/filesystem** (ex.: `.tmp.<uuid>`).
3. Aplicar apenas o frame/campo de *Key* (`TKEY` em MP3/AIFF, `INITIALKEY` em FLAC), sem alterar outros frames/capas/áudio.
4. Reabrir o ficheiro temporário para confirmar que o cabeçalho e a nova tag são legíveis e válidos.
5. Substituir o original via operação atómica de rename (`os.replace` em Python / equivalente do SO), preservando timestamps se desejável.
6. Em falha, apagar o ficheiro temporário e deixar o original intacto. **`.wav` é excluído por omissão.**

---

### 4.4 Rotação / retenção de backups e restauro com um clique

#### Política de rotação e retenção
- Nunca apagar automaticamente:
  - O **backup de linha de base** (o primeiro criado antes da primeira escrita da app).
  - Qualquer backup marcado como `pinned: true`.
- Para backups rotativos automáticos: reter, por omissão, os **últimos 10–20 snapshots** (configurável), eliminando apenas os mais antigos não-fixados e registando o evento em log.
- Antes de eliminar um backup antigo, garantir que existe pelo menos 1 backup mais recente validado.

#### Procedimento de Rollback / Restauro com 1 clique
1. Executar verificações pré-escrita: confirmar que `rekordbox` e `rekordboxAgent` estão **fechados** e que há lock exclusivo sobre `master.db`.
2. Selecionar o backup no histórico (com timestamp, versão do RB e resumo de alterações).
3. **Validar o backup antes de tocar na BD atual:** recalcular SHA-256 de todos os ficheiros listados no `manifest.json` e executar `PRAGMA cipher_integrity_check` + `PRAGMA quick_check` **na cópia do backup** (em leitura). Se algum hash falhar, abortar e recusar o restauro.
4. Mover (não apagar!) o `master.db` atual (e quaisquer `-wal`, `-shm`, `-journal` presentes) para uma pasta de quarentena (ex.: `quarantine/pre-rollback-<timestamp>/`) para permitir inclusive desfazer o rollback.
5. Copiar os ficheiros do backup para o destino real, garantindo **ausência** de `-wal`/`-shm` antigos residuais se o backup for um ficheiro `master.db` único já checkpointed.
6. Revalidar SHA-256 e executar `PRAGMA cipher_integrity_check` + `PRAGMA quick_check` no `master.db` restaurado.
7. Apresentar confirmação final ao utilizador indicando que pode abrir o Rekordbox com segurança.

---

## 5. Checklist de Segurança para o Arquiteto da Fase 2

- [ ] **Sem modificação de `.wav` por omissão:** toda a escrita de key em `.wav` ocorre exclusivamente em `master.db` (evita corrupção RIFF, incompatibilidade RF64 e erro `E-8305` em CDJs/XDJs).
- [ ] **Modo híbrido apenas *opt-in* para formatos seguros:** `.mp3`/`.aiff` (`TKEY`, preferir ID3v2.3 se possível para máxima compatibilidade) e `.flac` (`INITIALKEY`), usando escrita temporária + validação + substituição atómica.
- [ ] **Verificação de licença na escolha da stack:** `lofty-rs` (`MIT`/`Apache-2.0`) ou `taglib` (`LGPL-2.1-or-later`/`MPL`) vs. `mutagen` (`GPL-2.0-or-later`); `pyrekordbox` (`MIT`) vs. `rbox` (`GPL-3.0`).
- [ ] **Hard-block de processos ativos:** bloquear leitura de escrita/mutação se `rekordbox.exe`/`rekordboxAgent.exe` (Windows) ou `rekordbox`/`rekordboxAgent` (macOS) estiverem em execução; nunca executar *force-kill*.
- [ ] **Lock exclusivo + validação SQLCipher pré e pós-escrita:** `PRAGMA cipher_integrity_check` + `PRAGMA quick_check` (ou `integrity_check`).
- [ ] **Backup atómico isolado e imutabilidade de `master.backup*.db`:** nunca tocar nos 3 backups nativos do Rekordbox; gerir `wal_checkpoint(FULL)` ou cópia consistente de `master.db` + `-wal` + `-shm` + `manifest.json` com **SHA-256**.
- [ ] **Transação estrita com guarda otimista:** `BEGIN IMMEDIATE`, `UPDATE` parametrizado apenas nas colunas necessárias (`djmdContent.KeyID` validado contra `djmdKey` dinâmica), verificação de `rowcount`, `COMMIT`/`ROLLBACK`.
- [ ] **Testes empíricos obrigatórios na Fase 2 antes de produção:**
  - Comportamento real de `usn`, `rb_local_usn` e `rb_local_synced` no Rekordbox 6 e 7 (com e sem **Cloud Library Sync** ativo).
  - Precedência exata de `INITIALKEY` vs. `KEY` em `.flac` no Rekordbox 6/7.
  - Efeito real de *"Reload Tags"* em `.wav` com e sem chunk `id3 ` no Rekordbox 6/7.
  - Lista completa de processos auxiliares do Rekordbox 7 no Windows e macOS.
  - Verificação de que `ANLZ` (`.DAT`, `.EXT`, `.2EX`) e cues/beatgrids permanecem 100% intactos após atualização em lote de `KeyID`.
- [ ] **UX de segurança:** *Dry-run / Diff preview* obrigatório antes de gravar, aviso explícito sobre *"Reload Tags"* em `.wav` e botão de **Rollback com 1 clique** baseado em manifesto SHA-256 e pasta de quarentena.
- [ ] **Histórico de keys aplicadas:** guardar localmente as keys escritas pela app para reaplicação rápida caso o utilizador acione acidentalmente *"Reload Tags"* ou reanalise a coleção.
