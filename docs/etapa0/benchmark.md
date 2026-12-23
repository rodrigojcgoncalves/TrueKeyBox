# Etapa 0 — Benchmark de Precisão S-KEY (Gate G5)

> **Gerado em:** `2026-12-23T17:21:28.117401+00:00`  
> **Modelo:** `models/skey.onnx` (`musetric/skey-onnx`, MIT, `sha256=5113c1378c1007c8...`)  
> **Ordem das 24 classes:** confirmada 1-para-1 contra `deezer/skey/skey/key_detection.py` (`918b83d2`) e validada por self-check sintético (`C Major → 8B`, `A minor → 8A`).  
> **Nota metodológica:** A confiança abaixo usa a probabilidade *pré-2.º softmax* recuperada algebricamente (`p = ln(probs) + (1 - sum(ln(probs)))/24`, soma=1.0), desfazendo o duplo softmax do export ONNX sem alterar o `argmax`.  
> **Privacidade:** Relatório agregado sem títulos nem caminhos pessoais. O detalhe por faixa está em `etapa0/data/benchmark_detalhado.csv` (ignorado pelo Git).

## 1. Resumo da Amostra e Velocidade

- **Total selecionadas:** 80 | **Analisadas OK:** 80 | **Erros:** 0
- **Formatos analisados:** `{'.wav': 74, '.mp3': 5, '.aiff': 1}`
- **Tempo médio por faixa (CPU, 4 threads):** `0.760 s` (mediana `0.766 s`)

## 2. Concordância Global e por Grupo

> **Atenção:** Nas playlists `acid` e `schranz`, o utilizador já tinha copiado manualmente as keys do KeyFinder para o campo Key do Rekordbox (`RB == Comentários` é ~100% artificialmente). Por isso foi incluído o grupo `rb_vs_keyfinder` (20 faixas da biblioteca onde Rekordbox e Comentários ainda divergem).

| Grupo | Comparação | N | Exata (%) | MIREX (%) | Exata | 5ª | Relativa | Paralela | Outros |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `TOTAL` | S-KEY vs Comentários (KeyFinder) | 78 | **32.1%** | **41.9%** | 25 | 14 | 1 | 2 | 36 |
| `TOTAL` | Rekordbox vs Comentários (KeyFinder) | 78 | **74.4%** | **78.5%** | 58 | 4 | 0 | 6 | 10 |
| `TOTAL` | S-KEY vs Rekordbox | 80 | **28.8%** | **39.0%** | 23 | 13 | 1 | 7 | 36 |
| `acid` | S-KEY vs Comentários (KeyFinder) | 19 | **47.4%** | **56.3%** | 9 | 3 | 0 | 1 | 6 |
| `acid` | Rekordbox vs Comentários (KeyFinder) | 19 | **100.0%** | **100.0%** | 19 | 0 | 0 | 0 | 0 |
| `schranz` | S-KEY vs Comentários (KeyFinder) | 39 | **23.1%** | **33.3%** | 9 | 7 | 1 | 1 | 21 |
| `schranz` | Rekordbox vs Comentários (KeyFinder) | 39 | **100.0%** | **100.0%** | 39 | 0 | 0 | 0 | 0 |
| `rb_vs_keyfinder` | S-KEY vs Comentários (KeyFinder) | 20 | **35.0%** | **45.0%** | 7 | 4 | 0 | 0 | 9 |
| `rb_vs_keyfinder` | Rekordbox vs Comentários (KeyFinder) | 20 | **0.0%** | **16.0%** | 0 | 4 | 0 | 6 | 10 |
| `rb_vs_keyfinder` | S-KEY vs Rekordbox | 20 | **20.0%** | **32.5%** | 4 | 3 | 0 | 5 | 8 |

## 3. Calibração da Confiança (`S-KEY` vs Comentários/KeyFinder)

### 3.1 Por faixa de confiança

| Confiança (pré-2.º softmax) | N | Concordância Exata (%) | MIREX (%) |
| --- | ---: | ---: | ---: |
| `≥ 0.90` | 0 | 0.0% | 0.0% |
| `0.75 – 0.90` | 7 | 100.0% | 100.0% |
| `0.50 – 0.75` | 18 | 38.9% | 48.3% |
| `< 0.50` | 53 | 20.8% | 32.1% |

### 3.2 Cobertura e precisão acumulada por limiar (`conf >= limiar`)

| Limiar | Faixas (N) | Cobertura (%) | Concordância Exata (%) | MIREX (%) |
| ---: | ---: | ---: | ---: | ---: |
| `≥ 0.50` | 25 | 32.1% | **56.0%** | **62.8%** |
| `≥ 0.65` | 14 | 17.9% | **78.6%** | **83.6%** |
| `≥ 0.75` | 7 | 9.0% | **100.0%** | **100.0%** |
| `≥ 0.85` | 1 | 1.3% | **100.0%** | **100.0%** |
| `≥ 0.90` | 0 | 0.0% | **0.0%** | **0.0%** |
| `≥ 0.95` | 0 | 0.0% | **0.0%** | **0.0%** |

## 5. Comparação com `MusicalKeyCNN` (`keynet.onnx`, mesmas 80 faixas)

> **Executado em:** `2026-12-23T17:40:01.798889+00:00`  
> **Origem:** `a1ex90/MusicalKeyCNN` (`checkpoints/keynet.pt`, repo MIT; treino em GiantSteps-MTG — confirmar licença de redistribuição dos pesos antes de incluir em release).  
> **Pré-processamento:** 44.1 kHz mono → `librosa.cqt(hop=8820, n_bins=105, bpo=24, fmin=65 Hz)` → `log1p(|cqt|)[:, :-2]`. Ordem `0..11=1A..12A`, `12..23=1B..12B` validada por *self-check* sintético (`C Major → 8B`, `A minor → 8A`).

- **Analisadas OK:** 80/80 (erros=0) | **Tempo médio (decode + CQT + ONNX, 4 threads):** `0.821 s` (mediana `0.800 s`)

### 5.1 Concordância Global e por Grupo

| Grupo | Comparação | N | Exata (%) | MIREX (%) | Exata | 5ª | Relativa | Paralela | Outros |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `TOTAL` | **S-KEY vs MusicalKeyCNN** | 80 | **57.5%** | **62.5%** | 46 | 8 | 0 | 0 | 26 |
| `TOTAL` | MusicalKeyCNN vs Comentários (KeyFinder) | 78 | **35.9%** | **44.5%** | 28 | 13 | 0 | 1 | 36 |
| `TOTAL` | MusicalKeyCNN vs Rekordbox | 80 | **31.2%** | **41.2%** | 25 | 14 | 0 | 5 | 36 |
| `acid` | S-KEY vs MusicalKeyCNN | 20 | **75.0%** | **80.0%** | 15 | 2 | 0 | 0 | 3 |
| `acid` | MusicalKeyCNN vs Comentários (KeyFinder) | 19 | **57.9%** | **58.9%** | 11 | 0 | 0 | 1 | 7 |
| `schranz` | S-KEY vs MusicalKeyCNN | 40 | **47.5%** | **53.8%** | 19 | 5 | 0 | 0 | 16 |
| `schranz` | MusicalKeyCNN vs Comentários (KeyFinder) | 39 | **28.2%** | **41.0%** | 11 | 10 | 0 | 0 | 18 |
| `rb_vs_keyfinder` | S-KEY vs MusicalKeyCNN | 20 | **60.0%** | **62.5%** | 12 | 1 | 0 | 0 | 7 |
| `rb_vs_keyfinder` | MusicalKeyCNN vs Comentários (KeyFinder) | 20 | **30.0%** | **37.5%** | 6 | 3 | 0 | 0 | 11 |
| `rb_vs_keyfinder` | MusicalKeyCNN vs Rekordbox | 20 | **10.0%** | **21.5%** | 2 | 3 | 0 | 4 | 11 |

- **Quando `S-KEY == MusicalKeyCNN` (46/80 faixas, 57.5%):** concordância com KeyFinder = **51.1% exata / 58.2% MIREX** (`N=45`).

### 5.2 Diagnóstico do viés para `1A` (`G#m`)

| Fonte | `1A` em `schranz` | `1A` no TOTAL | Top-4 tonalidades em `schranz` |
| --- | :---: | :---: | --- |
| **Comentários (KeyFinder)** | 13/39 (33.3%) | 26/78 (33.3%) | `1A`: 13 (33.3%), `10A`: 6 (15.4%), `8A`: 4 (10.3%), `6A`: 4 (10.3%) |
| **S-KEY (`skey.onnx`)** | 2/40 (5.0%) | 6/80 (7.5%) | `9A`: 6 (15.0%), `6A`: 5 (12.5%), `4A`: 4 (10.0%), `2A`: 4 (10.0%) |
| **MusicalKeyCNN (`keynet.onnx`)** | 1/40 (2.5%) | 5/80 (6.2%) | `3A`: 6 (15.0%), `5A`: 5 (12.5%), `6A`: 5 (12.5%), `12A`: 4 (10.0%) |

### 5.3 Distribuição e calibração da confiança (`MusicalKeyCNN`)

| Confiança (softmax) | Faixas (% amostra) | vs KeyFinder: Exata (MIREX) | vs S-KEY: Exata (MIREX) |
| --- | ---: | ---: | ---: |
| `≥ 0.90` | 0 (0.0%) | 0.0% (0.0%) | 0.0% (0.0%) |
| `0.75 – 0.90` | 2 (2.5%) | 0.0% (10.0%) | 100.0% (100.0%) |
| `0.50 – 0.75` | 13 (16.2%) | 61.5% (65.4%) | 92.3% (96.2%) |
| `< 0.50` | 65 (81.2%) | 31.7% (41.3%) | 49.2% (54.6%) |

## 6. Decisão Final — Gate G5 (FECHADO)

- **Motor do MVP:** `models/skey.onnx` (**MIT**, `0.33 MB`, VQT embutida no grafo ONNX — zero DSP/CQT extra para portar em Rust).
- **Pipeline de inferência fechado (`07b_test_windows.py`):** descartar os primeiros e últimos **10%** da faixa, dividir o restante em **janelas de 30 s** com **passo de 15 s** (normalização de pico por janela, correção algébrica do 2.º *softmax*) e agregar por **Média Ponderada** (`peso = confiança máxima da janela`, Modo 2).
- **Resultados na amostra de validação (`20 schranz` + `10 acid`):**
  - Concordância contra `MusicalKeyCNN` subiu de `53.3%` → **`60.0%` exata** (`61.7%` → **`66.7%` MIREX**), com ganho de **`+10 p.p.` exata em `schranz`** (`40.0%` → `50.0%`).
  - Tempo médio: **`0.927 s/faixa`** (`+0.13 s/faixa` vs. faixa inteira).
  - Mantém confiança conservadora em faixas atonais/difíceis (ao contrário do Modo 3 Top-3, que inflacionou falsos positivos), protegendo a pré-seleção automática na tabela de revisão.
- **`MusicalKeyCNN` (`keynet.onnx`)** fica fora do MVP (mantido apenas como referência de validação na Etapa 0 devido à dependência de CQT externa e à licença CC BY-NC-SA 4.0 do dataset de treino GiantSteps-MTG).
