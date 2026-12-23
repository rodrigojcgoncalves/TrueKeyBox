# Etapa 0 — Contrato de Escrita do Rekordbox 7.2.18 (Gates G3 e G4)

> **Gerado em:** `2026-12-23T17:11:30.832561+00:00`  
> **Snapshot A (antes):** `20261223T170145Z`  
> **Snapshot B (depois de editar 1 Key na UI):** `20261223T171051Z`

## 1. Gate G3 — Diff linha-a-linha (Snapshot A → Snapshot B)

Total de tabelas com alterações (entre todas as tabelas de `master.db`): **2**.

| Tabela | Adicionadas | Removidas | Modificadas |
| --- | ---: | ---: | ---: |
| `agentRegistry` | 0 | 0 | 6 |
| `djmdContent` | 0 | 0 | 1 |

### 1.1 Alterações em `djmdContent`

**Registo `ID=191502769`** (colunas alteradas: `KeyID, TrackInfoUpdated, rb_local_usn, updated_at`):

| Coluna | Snapshot A | Snapshot B | Nota |
| --- | --- | --- | --- |
| `KeyID` | `'2768676593'` | `'520606343'` | `1A` (Camelot) → `8A` (Camelot) |
| `TrackInfoUpdated` | `'3'` | `'4'` |  |
| `rb_local_usn` | `163497` | `165302` |  |
| `updated_at` | `'2026-12-11 16:03:07.306 +00:00'` | `'2026-12-23 17:06:06.858 +00:00'` |  |

### 1.2 Alterações em `djmdKey`

- **Nenhuma linha criada, removida ou modificada em `djmdKey`** (manteve 50 entradas).

### 1.3 Alterações em `agentRegistry`

**`registry_id=localUpdateCount`:**

| Coluna | Snapshot A | Snapshot B |
| --- | --- | --- |
| `int_1` | `165300` | `165302` |

**`registry_id=LangPath`:**

| Coluna | Snapshot A | Snapshot B |
| --- | --- | --- |
| `updated_at` | `'2026-12-23 16:36:16.417 +00:00'` | `'2026-12-23 17:05:30.042 +00:00'` |

**`registry_id=SyncAnalysisDataRootPath`:**

| Coluna | Snapshot A | Snapshot B |
| --- | --- | --- |
| `updated_at` | `'2026-12-23 16:36:15.981 +00:00'` | `'2026-12-23 17:05:29.204 +00:00'` |

**`registry_id=notificationNextFetch`:**

| Coluna | Snapshot A | Snapshot B |
| --- | --- | --- |
| `date_1` | `'2026-12-24 04:36:34.640 +00:00'` | `'2026-12-24 05:05:46.666 +00:00'` |
| `date_2` | `'2026-12-23 16:36:34.640 +00:00'` | `'2026-12-23 17:05:46.666 +00:00'` |
| `updated_at` | `'2026-12-23 16:36:34.507 +00:00'` | `'2026-12-23 17:05:46.507 +00:00'` |

**`registry_id=notificationFetchedUID`:**

| Coluna | Snapshot A | Snapshot B |
| --- | --- | --- |
| `updated_at` | `'2026-12-23 16:36:34.512 +00:00'` | `'2026-12-23 17:05:46.512 +00:00'` |

**`registry_id=SyncSettingsRootPath`:**

| Coluna | Snapshot A | Snapshot B |
| --- | --- | --- |
| `updated_at` | `'2026-12-23 16:36:15.984 +00:00'` | `'2026-12-23 17:05:29.207 +00:00'` |


### 1.4 Outras tabelas alteradas durante a sessão do Rekordbox

- Nenhuma outra tabela alterada.

## 2. Gate G4 — Teste de Escrita em Cópia via `rbox==0.3.2`

> **Executado em:** `2026-12-23T17:12:31.311724+00:00`  
> **Base:** cópia isolada do Snapshot B (`20261223T171051Z`) em `etapa0/data/test_write/`  
> **Faixas testadas (3 locais, `ServiceID=0`):** 1 com key Camelot, 1 com key Classic, 1 sem key (`'0'`).

### 2.1 Método `rbox.update_content_key()`

- **Integridade pré-escrita:** `cipher_integrity_check=0 erros`, `quick_check=ok`
- **Integridade pós-escrita:** `cipher_integrity_check=0 erros`, `quick_check=ok`
- **Tabelas alteradas (1):** `djmdContent`

| `djmdContent.ID` | Colunas alteradas | `KeyID` antes → depois | `TrackInfoUpdated` | `rb_local_usn` | `updated_at` |
| --- | --- | --- | --- | --- | --- |
| `26351975` | `KeyID` | `2768676593` (1A) → `2025300388` (9A) | _não alterada_ | _não alterada_ | _não alterada_ |
| `261536209` | `KeyID` | `3027641225` (Am) → `2590249403` (4A) | _não alterada_ | _não alterada_ | _não alterada_ |
| `126993853` | `KeyID` | `0` (0) → `520606343` (8A) | _não alterada_ | _não alterada_ | _não alterada_ |

- **`djmdKey` alterada?** `False`
- **`agentRegistry.localUpdateCount`:** `NAO ALTERADA`
- **Colunas do contrato G3 em falta em `djmdContent`:** `['TrackInfoUpdated', 'rb_local_usn', 'updated_at']`
- **Colunas extra alteradas fora do contrato G3:** `nenhuma`

### 2.2 Método `rbox.update_content()`

- **Integridade pré-escrita:** `cipher_integrity_check=0 erros`, `quick_check=ok`
- **Integridade pós-escrita:** `cipher_integrity_check=0 erros`, `quick_check=ok`
- **Tabelas alteradas (2):** `agentRegistry, djmdContent`

| `djmdContent.ID` | Colunas alteradas | `KeyID` antes → depois | `TrackInfoUpdated` | `rb_local_usn` | `updated_at` |
| --- | --- | --- | --- | --- | --- |
| `26351975` | `KeyID, TrackInfoUpdated, rb_local_usn, updated_at` | `2768676593` (1A) → `2025300388` (9A) | `21` → `22` | `70708` → `165303` | `2026-12-23 17:12:29.923 +00:00` |
| `261536209` | `KeyID, TrackInfoUpdated, rb_local_usn, updated_at` | `3027641225` (Am) → `2590249403` (4A) | `47` → `48` | `64096` → `165304` | `2026-12-23 17:12:29.928 +00:00` |
| `126993853` | `KeyID, TrackInfoUpdated, rb_local_usn, updated_at` | `0` (0) → `520606343` (8A) | `2` → `3` | `117612` → `165305` | `2026-12-23 17:12:29.930 +00:00` |

- **`djmdKey` alterada?** `False`
- **`agentRegistry.localUpdateCount`:** `{'int_1': (165302, 165305)}`
- **Colunas do contrato G3 em falta em `djmdContent`:** `nenhuma`
- **Colunas extra alteradas fora do contrato G3:** `nenhuma`

## 3. Gate G6 — Teste Real Controlado no Rekordbox 7.2.18 (APROVADO)

> **Executado em:** `2026-12-23T20:59:37Z` (`etapa0/scripts/08_live_gate.py apply` → verificação visual no RB 7.2.18 → `restore`)  
> **Estado:** **APROVADO** — todos os 6 gates da Etapa 0 (`G1`–`G6`) concluídos.

- **Backup pré-escrita (isolado em `etapa0/data/live_gate_backup/`):**
  - `master.db` SHA-256 original: `3eaac099e59c4aef70e6bdecd034c12a733ea3826d01b67dc33871dd9c3dfb46`
  - Pré-integridade: `cipher_integrity_check = 0 erros`, `quick_check = ok`, lock exclusivo Windows OK.
- **Escrita real (`apply`):**
  - 3 faixas locais com cues alteradas via `rbox.update_content(item)` + `track_info_updated + 1` (`3A → 8A`, `1A → 8A`, `2A → 8A`).
  - `master.db` SHA-256 pós-escrita: `4caeb207abd2d3395e4efe969f84fde73e5190abada2a88557cbda40f5c53b6f`
  - Pós-integridade: `cipher_integrity_check = 0 erros`, `quick_check = ok`; contagens inalteradas (`djmdContent=4214`, `djmdKey=50`, `djmdCue=1347`, `djmdSongPlaylist=2186`).
- **Verificação visual no Rekordbox 7.2.18 (confirmada pelo utilizador):**
  - Abertura limpa sem avisos nem reanálise automática.
  - As 3 faixas exibiram **`8A`** em modo Alphanumeric e **`Am`** em modo Classic (confirmando que gravar a entrada Camelot existente em `djmdKey` preserva o toggle nativo do Rekordbox).
  - Cues, beatgrids e waveforms 100% intactos.
- **Restauro (`restore`):**
  - BD modificada movida para quarentena (`etapa0/data/live_gate_quarantine/20261223T205937Z_manual_restore`).
  - `master.db` restaurada *bit-exact* com SHA-256 final confirmado igual ao backup (`3eaac099e59c4aef70e6bdecd034c12a733ea3826d01b67dc33871dd9c3dfb46`) e integridade `(0, 'ok')`.

