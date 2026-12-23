# Etapa 0 — Inspeção Empírica de Esquema (Rekordbox 7.2.18)

> **Gerado em:** `2026-12-23T17:03:45.242205+00:00`  
> **Snapshot analisado:** `20261223T170145Z` (apenas cópia local em modo `ReadOnly`)  
> **Fingerprint do esquema:** `141da4039b011539f57203bc472141444a219998abc18fdb577b0853b09d247c` (gravado em `schema-fingerprint-7.2.18.json`)

## 1. Gate G1 — Acesso (`rbox` vs. SQLCipher bruto)

- **`rbox` (`OpenMode.ReadOnly`):** OK (`djmdKey=50`, `djmdContent=4214`, `djmdPlaylist=175`, `djmdSongPlaylist=2186`, `agentRegistry=9`, `get_local_usn()=165300`).
- **SQLCipher bruto (`mode=ro`):** OK (`cipher_version=4.12.0 community`, `journal_mode=wal`).
- **`PRAGMA cipher_integrity_check`:** `0` linhas de erro (`ok`).
- **`PRAGMA quick_check`:** `ok`.
- **Verificação cruzada `rbox` == SQLCipher:** OK em todas as 4 tabelas principais.

## 2. Tabelas `djmd*` e `agentRegistry`

| Tabela | Colunas | Registos |
| --- | ---: | ---: |
| `agentRegistry` | 13 | 9 |
| `djmdActiveCensor` | 16 | 0 |
| `djmdAlbum` | 15 | 1,163 |
| `djmdArtist` | 12 | 1,378 |
| `djmdCategory` | 14 | 22 |
| `djmdCloudExportPlaylist` | 16 | 0 |
| `djmdCloudExportSongPlaylist` | 13 | 0 |
| `djmdCloudFilterPlaylist` | 13 | 155 |
| `djmdCloudProperty` | 15 | 2 |
| `djmdColor` | 13 | 8 |
| `djmdContent` | 78 | 4,214 |
| `djmdCue` | 29 | 1,347 |
| `djmdDevice` | 12 | 1 |
| `djmdGenre` | 11 | 180 |
| `djmdHistory` | 15 | 726 |
| `djmdHotCueBanklist` | 15 | 0 |
| `djmdKey` | 12 | 50 |
| `djmdLabel` | 11 | 22 |
| `djmdMenuItems` | 12 | 27 |
| `djmdMixerParam` | 15 | 4,098 |
| `djmdMyTag` | 14 | 28 |
| `djmdPlaylist` | 16 | 175 |
| `djmdProperty` | 12 | 1 |
| `djmdRecommendLike` | 15 | 0 |
| `djmdRelatedTracks` | 15 | 4 |
| `djmdSampler` | 14 | 5 |
| `djmdSharedPlaylist` | 11 | 0 |
| `djmdSharedPlaylistUser` | 15 | 0 |
| `djmdSongHistory` | 13 | 10,512 |
| `djmdSongHotCueBanklist` | 31 | 0 |
| `djmdSongMyTag` | 13 | 408 |
| `djmdSongPlaylist` | 13 | 2,186 |
| `djmdSongRelatedTracks` | 13 | 0 |
| `djmdSongRequestList` | 12 | 0 |
| `djmdSongSampler` | 13 | 8 |
| `djmdSongTagList` | 12 | 5 |
| `djmdSort` | 13 | 17 |

## 3. Gate G2 — Análise Completa de `djmdKey`

Total de linhas em `djmdKey`: **50** (colunas: `ID, ScaleName, Seq, UUID, rb_data_status, rb_local_data_status, rb_local_deleted, rb_local_synced, usn, rb_local_usn, created_at, updated_at`).

### 3.1 Distribuição de tipos/vazios em `djmdContent.KeyID`

| `typeof(KeyID)` | Estado | Faixas |
| --- | --- | ---: |
| `text` | `<NON-EMPTY>` | 4,060 |
| `text` | `<ZERO>` | 154 |

### 3.2 Todas as entradas de `djmdKey`

| ID | ScaleName | Tónica | Modo | Camelot | Estilo | Classificação | Uso total | Uso local (`ServiceID=0`) | `usn` | `rb_local_usn` |
| --- | --- | :---: | :---: | :---: | --- | --- | ---: | ---: | ---: | ---: |
| `42239630` | `F` | 5 | `M` | `7B` | classic | **canonica** | 13 | 13 | None | 791 |
| `171944719` | `Amaj` | 9 | `M` | `11B` | classic | **alias** | 1 | 1 | None | 83307 |
| `254495128` | `11B` | 9 | `M` | `11B` | camelot | **alias** | 60 | 60 | None | 46419 |
| `304554467` | `D` | 2 | `M` | `10B` | classic | **canonica** | 11 | 11 | None | 1290 |
| `319118644` | `3B` | 1 | `M` | `3B` | camelot | **alias** | 39 | 39 | None | 47621 |
| `412359650` | `Fm` | 5 | `m` | `4A` | classic | **canonica** | 81 | 81 | None | 1055 |
| `520606343` | `8A` | 9 | `m` | `8A` | camelot | **alias** | 264 | 264 | None | 44412 |
| `558401883` | `Gm` | 7 | `m` | `6A` | classic | **canonica** | 83 | 83 | None | 606 |
| `723410230` | `Db` | 1 | `M` | `3B` | classic | **canonica** | 5 | 5 | None | 5972 |
| `788105137` | `3A` | 10 | `m` | `3A` | camelot | **alias** | 188 | 188 | None | 44563 |
| `925510472` | `E` | 4 | `M` | `12B` | classic | **canonica** | 21 | 21 | None | 1308 |
| `1267202440` | `B` | 11 | `M` | `1B` | classic | **canonica** | 14 | 14 | None | 4382 |
| `1312060005` | `Dbm` | 1 | `m` | `12A` | classic | **canonica** | 51 | 51 | None | 1019 |
| `1430574201` | `Abm` | 8 | `m` | `1A` | classic | **canonica** | 74 | 74 | None | 700 |
| `1483831154` | `Ebm` | 3 | `m` | `2A` | classic | **canonica** | 78 | 78 | None | 771 |
| `1490710606` | `Bbm` | 10 | `m` | `3A` | classic | **canonica** | 48 | 48 | None | 1072 |
| `1529752283` | `Bm` | 11 | `m` | `10A` | classic | **canonica** | 52 | 52 | None | 660 |
| `1549541020` | `12B` | 4 | `M` | `12B` | camelot | **alias** | 79 | 79 | None | 44534 |
| `1941447764` | `8B` | 0 | `M` | `8B` | camelot | **alias** | 56 | 56 | None | 44366 |
| `2025300388` | `9A` | 4 | `m` | `9A` | camelot | **alias** | 205 | 205 | None | 44493 |
| `2035124277` | `9B` | 7 | `M` | `9B` | camelot | **alias** | 58 | 58 | None | 44605 |
| `2100203028` | `4B` | 8 | `M` | `4B` | camelot | **alias** | 53 | 53 | None | 45892 |
| `2170532229` | `7B` | 5 | `M` | `7B` | camelot | **alias** | 63 | 63 | None | 44319 |
| `2202894201` | `12A` | 1 | `m` | `12A` | camelot | **alias** | 95 | 95 | None | 46508 |
| `2221791696` | `Cm` | 0 | `m` | `5A` | classic | **canonica** | 62 | 62 | None | 1527 |
| `2403393700` | `2B` | 6 | `M` | `2B` | camelot | **alias** | 53 | 53 | None | 44597 |
| `2590249403` | `4A` | 5 | `m` | `4A` | camelot | **alias** | 264 | 264 | None | 44306 |
| `2620002490` | `C` | 0 | `M` | `8B` | classic | **canonica** | 7 | 7 | None | 1193 |
| `2642540552` | `11A` | 6 | `m` | `11A` | camelot | **alias** | 219 | 219 | None | 44949 |
| `2667768215` | `5A` | 0 | `m` | `5A` | camelot | **alias** | 136 | 136 | None | 44446 |
| `2676704675` | `Fmin` | 5 | `m` | `4A` | classic | **alias** | 1 | 1 | None | 80741 |
| `2683032607` | `10A` | 11 | `m` | `10A` | camelot | **alias** | 154 | 154 | None | 44842 |
| `2693826130` | `1B` | 11 | `M` | `1B` | camelot | **alias** | 36 | 36 | None | 44339 |
| `2728810719` | `Bb` | 10 | `M` | `6B` | classic | **canonica** | 11 | 11 | None | 6130 |
| `2768676593` | `1A` | 8 | `m` | `1A` | camelot | **alias** | 307 | 307 | None | 44399 |
| `2857057420` | `6B` | 10 | `M` | `6B` | camelot | **alias** | 35 | 35 | None | 44805 |
| `3027641225` | `Am` | 9 | `m` | `8A` | classic | **canonica** | 84 | 84 | None | 1447 |
| `3190748801` | `F#` | 6 | `M` | `2B` | classic | **canonica** | 12 | 12 | None | 1692 |
| `3231339394` | `G` | 7 | `M` | `9B` | classic | **canonica** | 15 | 15 | None | 1508 |
| `3411060729` | `Dm` | 2 | `m` | `7A` | classic | **canonica** | 59 | 59 | None | 1037 |
| `3465333099` | `Eb` | 3 | `M` | `5B` | classic | **canonica** | 14 | 14 | None | 7214 |
| `3621021303` | `7A` | 2 | `m` | `7A` | camelot | **alias** | 155 | 155 | None | 44671 |
| `3853771645` | `5B` | 3 | `M` | `5B` | camelot | **alias** | 45 | 45 | None | 44506 |
| `3905811464` | `10B` | 2 | `M` | `10B` | camelot | **alias** | 48 | 48 | None | 46678 |
| `3914667454` | `Em` | 4 | `m` | `9A` | classic | **canonica** | 75 | 75 | None | 1124 |
| `4005515099` | `F#m` | 6 | `m` | `11A` | classic | **canonica** | 65 | 65 | None | 680 |
| `4011964241` | `Ab` | 8 | `M` | `4B` | classic | **canonica** | 12 | 12 | None | 4553 |
| `4150548983` | `6A` | 7 | `m` | `6A` | camelot | **alias** | 331 | 331 | None | 44576 |
| `4211915656` | `A` | 9 | `M` | `11B` | classic | **canonica** | 12 | 12 | None | 1655 |
| `4233601627` | `2A` | 3 | `m` | `2A` | camelot | **alias** | 156 | 156 | None | 44755 |

## 4. `djmdContent`: `ServiceID`, `Date Added` e `USN`

### 4.1 Distribuição de `ServiceID`

| `ServiceID` | Tipo | Registos |
| --- | --- | ---: |
| `0` | `integer` | 4,214 |

### 4.2 Colunas candidatas a *Date Added* (apenas `ServiceID = 0`)

| Coluna | Não-nulos | Não-vazios | Mínimo | Máximo |
| --- | ---: | ---: | --- | --- |
| `StockDate` | 4,214 | 4,214 | `2024-08-22` | `2026-12-18` |
| `DateCreated` | 4,214 | 4,213 | `2015-09-07` | `2026-12-17` |
| `ReleaseDate` | 4,214 | 37 | `2008-07-10` | `2026-11-20` |
| `created_at` | 4,214 | 4,214 | `2024-08-22 16:07:56.024 +00:00` | `2026-12-18 22:45:44.340 +00:00` |
| `updated_at` | 4,214 | 4,214 | `2024-08-22 16:08:03.338 +00:00` | `2026-12-23 00:40:59.967 +00:00` |

### 4.3 Colunas de sincronização (`USN`) em `djmdContent`

| Coluna | Mínimo | Máximo | Valores distintos |
| --- | ---: | ---: | ---: |
| `usn` | None | None | 0 |
| `rb_local_usn` | 200 | 165300 | 4,214 |
| `rb_local_synced` | 0 | 0 | 1 |
| `rb_local_deleted` | 0 | 0 | 1 |

## 5. `djmdPlaylist`: Tipos e Flag de Smart Playlists

| `Attribute` | Tem `SmartList` XML? | Quantidade | Interpretação esperada |
| ---: | :---: | ---: | --- |
| `0` | `False` | 142 | Playlist normal |
| `1` | `False` | 33 | Pasta (Folder) |

## 6. `agentRegistry` (sanitizado)

| `registry_id` | `id_1` presente? | `int_1` | `str_1` presente? (len) | `updated_at` |
| --- | :---: | ---: | --- | --- |
| `LangPath` | `False` | None | True (64) | `2026-12-23 16:36:16.417 +00:00` |
| `SyncAnalysisDataRootPath` | `False` | None | True (54) | `2026-12-23 16:36:15.981 +00:00` |
| `SyncSettingsRootPath` | `False` | None | True (49) | `2026-12-23 16:36:15.984 +00:00` |
| `agentCredentials` | `True` | None | True (151) | `2026-12-23 16:36:19.855 +00:00` |
| `localUpdateCount` | `False` | 165300 | False (0) | `2024-08-22 16:07:54.151 +00:00` |
| `notificationFetchedUID` | `True` | None | False (0) | `2026-12-23 16:36:34.512 +00:00` |
| `notificationLastReported` | `False` | None | False (0) | `2026-12-18 22:40:33.182 +00:00` |
| `notificationNextFetch` | `False` | 43200 | True (9) | `2026-12-23 16:36:34.507 +00:00` |
| `unrecoverableAuth` | `False` | 0 | False (0) | `2026-12-23 16:36:19.647 +00:00` |
