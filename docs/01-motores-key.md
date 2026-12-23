# Motores de Deteção de Tonalidade Musical (Key) — Análise Técnica

> **Âmbito:** Fase 1 (Investigação) do projeto definido em [`briefing-projeto.md`](../briefing-projeto.md).
> **Critério de rigor:** Todos os repositórios, licenças, versões e métricas abaixo foram verificados via pesquisa web em fontes públicas. Dados não confirmados diretamente são assinalados explicitamente como *não verificado*.

---

## 1. Visão Geral do Benchmark de Referência (GiantSteps Key & Métrica MIREX)

Na literatura de *Music Information Retrieval* (MIR) para música eletrónica, o benchmark padrão é o **GiantSteps Key Dataset** (604 excertos de 2 minutos retirados da Beatport, abrangendo EDM, House, Techno, Trance, Dubstep, etc.). O **GiantSteps-MTG Key Dataset** é normalmente usado para treino, mantendo o GiantSteps original para avaliação.

A avaliação segue a **pontuação ponderada MIREX** (*MIREX Weighted Score*), que atribui crédito parcial a erros harmonicamente próximos:

| Relação com a Key Real | Peso MIREX | Exemplo (Real = `Am` / `8A`) |
| --- | :---: | --- |
| Exata | `1.0` | `Am` (`8A`) |
| Quinta perfeita (+7 ou −7 semitons) | `0.5` | `Em` (`9A`) ou `Dm` (`7A`) |
| Relativa maior/menor | `0.3` | `C` (`8B`) |
| Paralela maior/menor | `0.2` | `A` (`11B`) |
| Outros erros | `0.0` | Restantes tonalidades |

**Nota crítica:** O GiantSteps é EDM genérico (Beatport). Para **Hard Techno, Schranz e Industrial Techno**, ainda não existe um benchmark público padrão verificado — a precisão real neste subgénero tenderá a diferir e deve ser validada com um conjunto próprio na Fase 2.

---

## 2. Motores Open-Source e Bibliotecas Avaliadas

### 2.1 `libKeyFinder` e Ferramentas Associadas

- **Repositório ativo:** [`mixxxdj/libkeyfinder`](https://github.com/mixxxdj/libkeyfinder)
  - Mantido pela equipa do **Mixxx** desde 2020. Modernizado para CMake, C++11 e GitHub Actions CI.
  - Última release identificada: **`v2.2.8`** (inclui migração de testes para Catch3 e atualização de requisitos CMake).
  - Dependência principal: **FFTW3** (para FFTs). Não descodifica áudio por si só — recebe PCM.
  - Licença: **GPL-3.0-or-later** (copyleft forte).
- **Repositório original:** [`ibsh/libKeyFinder`](https://github.com/ibsh/libKeyFinder)
  - Implementação original criada por Ibrahim Sha'ath (tese de mestrado de 2011). Encontra-se **depreciado/arquivado** a favor do fork mantido em `mixxxdj/libkeyfinder` (também existiu a GUI legada [`ibsh/is_KeyFinder`](https://github.com/ibsh/is_KeyFinder)).
- **Wrapper CLI:** [`evanpurkhiser/keyfinder-cli`](https://github.com/evanpurkhiser/keyfinder-cli)
  - *Nota de verificação:* Não foi confirmada a existência de `evansm7/keyfinder-cli`; o repositório real encontrado e documentado em gestores de pacotes (ex.: Arch/Nix) é **`evanpurkhiser/keyfinder-cli`**.
  - Licença: **GPL-3.0**.
  - Dependência: **FFmpeg** para descodificação de formatos (`.wav`, `.mp3`, `.flac`, `.aiff`, etc.).
  - Suporta saída direta em notação padrão, **Camelot** (`-n camelot`) e **Open Key** (`-n openkey`).
- **Pipeline do Mixxx:** [`mixxxdj/mixxx`](https://github.com/mixxxdj/mixxx)
  - A partir do **Mixxx 2.3**, o detetor de key padrão passou a ser o `mixxxdj/libkeyfinder` (**GPL-3.0-or-later**).
  - Historicamente, versões anteriores (e fallback legado) usaram algoritmos **Queen Mary** (`qm-dsp` / `qm-vamp-plugins`, licenciados sob **GPLv2+** / GPL, com licenciamento comercial separado via QM Innovation).
- **Precisão e limitações:**
  - Baseado nos perfis tonais de Sha'ath sobre cromagrama. As fontes consultadas indicam exatidão base na ordem de ~60% em EDM genérico (GiantSteps), mas o *weighted score* exato da `v2.2.8` sem pré-processamento extra não foi confirmado em tabela oficial independente (*não verificado*).
  - **Vantagens:** Muito leve, rápido em C++, zero dependência de PyTorch/GPU, saída nativa em Camelot/Open Key via CLI.
  - **Desvantagens:** Copyleft GPL-3.0; algoritmo de 2011 menos preciso que CNNs modernas em faixas percussivas/dissonantes; não expõe facilmente probabilidades/top-K alternativas pela CLI.

---

### 2.2 `Essentia` (`MTG/essentia`)

- **Repositório:** [`MTG/essentia`](https://github.com/MTG/essentia) (Music Technology Group, UPF — Barcelona).
- **Licença:** **AGPL-3.0** (copyleft **ainda mais restritivo** que GPLv3: obriga a disponibilizar código-fonte mesmo em uso em rede/serviço SaaS). Os modelos pré-treinados de ML distribuídos pelo MTG são tipicamente licenciados sob **CC BY-NC-SA 4.0** (uso não comercial; licenças comerciais sob consulta).
- **Algoritmo principal:** `KeyExtractor` (construído sobre `HPCP` + `Key`), que calcula um *Harmonic Pitch Class Profile* e faz correlação contra perfis tonais (`profileType`):
  - **`bgate`** *(default atual)*: Perfil derivado do dataset Beatport (semelhante a `braw`), mas com os 4 elementos menos relevantes zerados para reduzir ruído.
  - **`edma`**: Perfil EDM automático (*EDM-Auto*) extraído de análise de corpus eletrónico (Faraldo et al., 2016).
  - **`edmm`**: Perfil EDM manual (*EDM-Manual*) ajustado heuristicamente para refletir o forte predomínio de modos menores em EDM (classificando alguns modos maiores como menores para maximizar pontuação global).
  - **`shaath`**: Baseado nos perfis de Ibrahim Sha'ath (KeyFinder).
  - **`temperley` / `temperley2005`**: Corpus clássico europeu (bom para música tonal clássica).
  - **`krumhansl`**: Perfis cognitivos Krumhansl-Schmuckler (orientados a pop/música ocidental tradicional).
  - Outros suportados: `diatonic`, `weichai`, `tonictriad`, `thpcp`, `gomez`, `noland`, `faraldo`, `pentatonic`, `braw`.
- **Benchmarks publicados (Faraldo et al., ECIR 2016 — GiantSteps Key):**
  - `edma`: **67.3%** *weighted score* (e 76.0% no dataset Beatles).
  - `edmm` (com *spectral whitening* e correção de afinação/detuning): **72.0%** *weighted score*.
  - *Nota:* Valores exatos isolados de `bgate`, `shaath`, `temperley` e `krumhansl` no mesmo protocolo exato não foram confirmados nesta pesquisa (*não verificado*).
- **`essentia-tensorflow` e modelos neuronais:**
  - Existe a variante `essentia-tensorflow`, mas nas fontes verificadas ela é usada essencialmente para tarefas de *high-level classification* (género, *mood*, auto-tagging, *embeddings*). O `KeyExtractor` oficial continua a ser um pipeline DSP/HPCP (não foi encontrado um modelo pré-treinado oficial de key detection em `essentia-tensorflow` — *não verificado*).
- **Limitações graves de empacotamento em Windows:**
  - As *wheels* oficiais no PyPI (`pip install essentia` / `essentia-tensorflow`) são construídas e suportadas oficialmente apenas para **Linux e macOS**.
  - **Não existem wheels oficiais prontas para Python nativo em Windows.** Para usar em Windows é necessário:
    1. Compilar a biblioteca C++ ou o binário CLI `streaming_extractor_music.exe` (via cross-compilação MinGW — complexo e difícil de manter), **ou**
    2. Executar via **WSL** (Ubuntu) compilando com `waf` e dependências (`libavcodec-dev`, `libavformat-dev`, `libtag1-dev`, etc.), **ou**
    3. Correr via **Docker** (`mtgupf/essentia`, exigindo Docker/WSL2 no PC do utilizador final).
  - Para uma app desktop Windows destinada a DJs, exigir WSL ou Docker inviabiliza a experiência de utilizador.

---

### 2.3 `Madmom` (`CPJKU/madmom`)

- **Repositório:** [`CPJKU/madmom`](https://github.com/CPJKU/madmom) (JKU Linz / OFAI).
- **Componente de key:** `madmom.features.key.CNNKeyRecognitionProcessor` — utiliza um *ensemble* de redes neuronais convolucionais (CNN) que processam frames de áudio e devolvem probabilidades para as 24 tonalidades maiores e menores.
- **Precisão documentada:**
  - Na avaliação comparativa citada no paper do **S-KEY** (Deezer, arXiv:2501.12907), o `madmom` atinge **71.0%** de *MIREX score* no GiantSteps (604 excertos).
  - Trabalhos relacionados da mesma equipa (Korzeniowski & Widmer, EUSIPCO 2017 / ISMIR 2018) reportam valores em torno de **74.3%** no GiantSteps para CNNs dedicadas à key (nota: confirmar na Fase 2 se o checkpoint exato distribuído no `madmom` corresponde ao modelo de 71.0%).
- **Licenciamento (armadilha crítica):**
  - Código-fonte: **BSD** (permissiva).
  - **Modelos e pesos pré-treinados:** **CC BY-NC-SA 4.0** (proíbe uso comercial sem autorização expressa dos autores).
- **Manutenção e compatibilidade Windows / Python moderno:**
  - Biblioteca de origem académica com ciclos de release lentos.
  - Releases antigas no PyPI sofrem de **problemas conhecidos de compatibilidade com Python 3.10–3.12 e NumPy recente** (depreciações e erros de tipagem/arrays).
  - Correções para Python 3.12 e NumPy moderno foram integradas na branch `main` do GitHub, exigindo frequentemente instalação direta a partir do código-fonte (`pip install https://github.com/CPJKU/madmom/archive/main.zip`) e compilação de extensões Cython em Windows (MSVC Build Tools).

---

### 2.4 `Librosa` (`librosa/librosa`)

- **Repositório:** [`librosa/librosa`](https://github.com/librosa/librosa)
- **Licença:** **ISC** (permissiva, equivalente funcionalmente a MIT/BSD-2-Clause).
- **Abordagem para deteção de key:**
  - **Não inclui um detetor de key pronto a usar** (*out-of-the-box*). O projeto mantém o foco na extração de características de áudio.
  - A abordagem clássica construída por cima do `librosa` extrai cromagramas via `librosa.feature.chroma_cqt` (Constant-Q Transform) ou `librosa.feature.chroma_cens` (suavizado e normalizado em energia), faz média temporal e calcula correlação contra perfis Krumhansl-Schmuckler (24 templates).
- **Porque é limitada para DJs / eletrónica pesada:**
  - Os perfis Krumhansl-Schmuckler vêm de experiências psicoacústicas com música tonal ocidental clássica/pop — têm desempenho fraco perante harmonia modal/menor dominante, ausência de progressões de acordes e percussão intensa.
  - Sem pré-processamento dedicado (HPSS/separação harmónico-percussiva, *spectral whitening*, correção de *detuning* e perfis EDM ou redes neuronais), apresenta precisão significativamente inferior a `Essentia (edmm)`, `MusicalKeyCNN` ou `S-KEY` (*número exato GiantSteps não verificado por não ser um algoritmo único padronizado*).
  - **Papel recomendado:** Biblioteca auxiliar útil para pré-processamento, leitura de áudio (via `soundfile`), cálculo de CQT/HPSS e prototipagem — **não** como motor principal de key.

---

### 2.5 Alternativas Recentes / Ativas e Ecossistema Rust

#### A. Deezer `S-KEY` (`deezer/skey`) e `musetric/skey-onnx` ⭐
- **Paper:** *S-KEY: Self-supervised Learning of Major and Minor Keys from Audio*, ICASSP 2025, [arXiv:2501.12907](https://arxiv.org/abs/2501.12907) (Deezer Research & Nantes Université).
- **Repositório oficial:** [`deezer/skey`](https://github.com/deezer/skey) — licença **MIT**.
- **Como funciona:** Arquitetura **ChromaNet** (VQT harmónico / CQT → blocos ConvNeXt 2D → *octave pooling* para 12 classes cromáticas → *global time pooling* → classificador 1×1 → softmax para 24 classes). Treinado de forma **auto-supervisionada** (sem anotações humanas) com pseudolabels de cromas invariantes a transposição.
- **Precisão verificada no GiantSteps Key (604 excertos, MIREX score):**
  - Treinado em 60k músicas: **71.7%**.
  - Escalado para 1M de músicas do catálogo Deezer: **72.1%** (superando os 71.0% do baseline `madmom` reportado no mesmo paper).
- **Distribuição ONNX ultraleve:** [`musetric/skey-onnx`](https://huggingface.co/musetric/skey-onnx) (Hugging Face)
  - Exporta o grafo completo (incluindo extração VQT harmónica via `nnAudio` dentro do próprio grafo ONNX) para **`skey.onnx`**.
  - Tamanho total float32: **338 482 bytes (~0.33 MB)**.
  - Entrada esperada: áudio mono **22.05 kHz**.
  - Licença: **MIT** (herda a licença do `deezer/skey`).
  - *Não verificado:* Confirmar na Fase 2 se o checkpoint exportado em `musetric/skey-onnx` corresponde ao modelo de 60k ou 1M de músicas, e medir a velocidade real em CPU Windows (e em faixas de Hard Techno).
  - **Impacto prático:** Corre em **ONNX Runtime** puro (Python, Rust `ort`, C++ ou até WASM), **sem PyTorch, sem GPU, sem FFmpeg interno, sem copyleft GPL/AGPL e com menos de 0.5 MB de modelo**.

#### B. `MusicalKeyCNN` / KeyNet (`a1ex90/MusicalKeyCNN`) ⭐
- **Repositório:** [`a1ex90/MusicalKeyCNN`](https://github.com/a1ex90/MusicalKeyCNN)
- **Licença:** **MIT** (código). *Nota: verificar licença específica do dataset/pesos `keynet.pt` caso exista distribuição comercial.*
- **Arquitetura:** Implementação em **PyTorch** da CNN de estimação de tonalidade baseada em Korzeniowski & Widmer (treino com GiantSteps-MTG e saída mapeada diretamente para a *Camelot Wheel* `1A–12A`, `1B–12B`).
- **Benchmark publicado no README do repositório (GiantSteps Key Dataset):**

| Método | Weighted Score | Exata | 5ª | Relativa | Paralela | Outros |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`keynet.pt` (MusicalKeyCNN)** | **73.51%** | 66.72% | 8.11% | 6.79% | 3.48% | 14.90% |
| **Mixed In Key 8.3** *(ref. comercial)* | **75.70%** | 69.37% | 8.11% | 5.13% | 3.64% | 13.74% |
| **Rekordbox 7.12** *(baseline atual)* | **65.53%** | 56.79% | 11.92% | 5.96% | 4.97% | 20.36% |

- *Nota importante:* Estes números são os reportados diretamente pelo autor do repositório `a1ex90/MusicalKeyCNN` — fornecem um ótimo ponto de comparação relativa (o Rekordbox 7.12 fica ~10 pontos percentuais abaixo do Mixed In Key 8.3, e o `keynet.pt` aproxima-se muito do Mixed In Key). Recomenda-se validar a estabilidade de inferência e exportar para **ONNX** se for escolhido, para evitar empacotar PyTorch completo (~1–2 GB) no instalador Windows.
- **Alternativa relacionada:** [`hendriks73/key-cnn`](https://github.com/hendriks73/key-cnn) (framework CNN para estimação harmónica/tonal global; métricas GiantSteps e licença *não verificadas* em detalhe nesta pesquisa).

#### C. Crate Rust: `stratum-dsp` (`HLLMR-VENTURES/stratum-dsp`)
- **Repositório:** [`HLLMR-VENTURES/stratum-dsp`](https://github.com/HLLMR-VENTURES/stratum-dsp)
- **Licença:** Dual **MIT ou Apache-2.0** (totalmente permissiva).
- **Características técnicas:**
  - Escrito em **Rust puro**, dependências mínimas (`rustfft`, `serde`, `log`). Zero bindings C obrigatórios.
  - Descodificação opcional de MP3, AAC, FLAC, WAV, etc. via feature `decode` (**Symphonia** — puro Rust, sem necessidade de FFmpeg!).
  - Deteção de key: 24 tonalidades maiores/menores usando HPCP comparado com perfis EDM (Faraldo, 2017). Devolve **confiança** (*confidence*), **clareza tonal** (*tonal-clarity*) e suporta notações standard, alfanumérica (`8A`) e Open Key (`1m`).
  - Bónus: também calcula BPM, *tempogram* e *beat grid*.
- **Benchmark GiantSteps Key (documentado e reproduzível via `cargo run --package stratum-dsp --bench giantsteps`):**
  - *Weighted score* (regra MIREX 2017): **63.6%** (com variantes base entre ~61% e ~65.3% conforme configuração/tuning).
  - Velocidade: muito elevada em CPU *single-thread* (uma fração de segundo por faixa; *números exatos de ms/faixa em Windows não verificados*).
- **Outras crates Rust existentes (menor maturidade/uso):**
  - `oximedia-mir`: inclui `KeyDetector` baseado em Krumhansl-Schmuckler sobre PCM.
  - `streaming-audio-analysis`: análise PCM em memória com janela deslizante (key, tempo, mood).
  - `libkeyfinder-sys`: bindings FFI para o `libkeyfinder` C++ (herda dependência C++/FFTW3 e licença **GPL-3.0-or-later**).

---

## 3. Avaliação Específica: Hard Techno, Schranz e Industrial Techno

As faixas de Hard Techno (145–160+ BPM), Schranz e Industrial Techno apresentam características acústicas que quebram facilmente detetores clássicos desenvolvidos para pop ou house melódico:

### 3.1 Fatores de Falha Típicos

| Característica do Género | Impacto na Deteção de Key |
| --- | --- |
| **Distorção e saturação pesada** (*wave-shaping*, *hard clipping*, *bit-crushing*) | Introduzem harmónicos artificiais e energia de banda larga, mascarando o conteúdo tonal real e "achatando" o cromagrama. |
| **Percussão densa e secções atonais/noise** | Intros, outros e secções industriais têm energia predominantemente percussiva/ruidosa. Se a análise média incluir toda a faixa por igual, o ruído dilui a assinatura harmónica dos *synths*/*leads*/*pads*. |
| **Rumble kicks e kicks afinados (*pitched kicks*)** | O *rumble* (kick com reverb/delay muito comprimido) concentra enorme energia nos sub-graves (< 120 Hz). Se o kick não estiver afinado exatamente na tónica — ou se o *pitch envelope* do kick deslizar de agudo para grave — engana os bins mais graves do CQT/HPCP. Por outro lado, em faixas industriais puras, o kick afinado e o *rumble* podem ser o *único* elemento tonal fiável. |
| **Viés tonal (Minor / Frígio / Modal)** | Quase todo o subgénero é menor ou modal — em especial o **modo Frígio** (3.º modo da escala maior; ex.: Mi Frígio = `E–F–G–A–B–C–D`, caracterizado pela 2.ª menor `F`). Os templates maior/menor clássicos não representam o grau ♭2 e tendem a confundir a faixa com a relativa maior ou com a subdominante/quinta. |
| **Erros típicos de relação harmónica** | Em benchmarks (ex.: tabela do `MusicalKeyCNN`), ~18–23% das previsões do Rekordbox caem em **quinta perfeita (11.92%)**, **relativa maior/menor (5.96%)** ou **paralela (4.97%)**. Em Industrial/Schranz, a confusão mais frequente para o DJ é a **5ª** (ex.: ouvir `Em` quando a faixa é `Am`, devido à forte presença do harmónico de 5.ª nos *synths* e kicks distorcidos) e a **relativa** (classificar uma faixa sombria como `C` maior quando é `Am`). |

### 3.2 Estratégias Práticas de Pré-Processamento e Agregação

1. **Segmentação / seleção de janelas:**
   - Ignorar os primeiros ~10–15% e últimos ~10–15% (intros/outros tipicamente percussivos ou misturados para DJ).
   - Analisar janelas deslizantes (ex.: 15–30 s) e ponderar o voto de cada janela pela sua **entropia tonal / clareza tonal** (*tonal clarity* / pico do softmax): janelas puramente ruidosas recebem peso próximo de zero; *breakdowns*, *leads* e secções harmónicas dominam a decisão.
2. **Filtragem de sub-graves e comparação multi-banda:**
   - Calcular uma estimativa na banda **média-aguda (ex.: ~120 Hz – 4 kHz)** para isolar *synths*/*acid lines*/*stabs* do *rumble*, e opcionalmente comparar com a fundamental do sub-grave (**~35 – 120 Hz**) para detetar se o *pitched kick* confirma ou contradiz a tónica.
   - Em motores DSP, aplicar **HPSS** (separação harmónico-percussiva) ou **spectral whitening** antes do HPCP para reduzir o domínio dos transientes de Schranz.
3. **Correção de afinação (*detuning*):**
   - Muitas faixas antigas/vinil ou *pitched* não estão exatamente em `A4 = 440 Hz`. Estimar o desvio de afinação e compensá-lo antes do HPCP melhora significativamente perfis como `edmm` (documentado em Faraldo et al., 2016).
4. **Ensemble / votação calibrada e score de confiança:**
   - Combinar dois motores de naturezas distintas — p. ex., um modelo neural (`S-KEY` ou `MusicalKeyCNN`) com um motor DSP focado em EDM (`stratum-dsp`) ou segundo modelo neural (`S-KEY` + `MusicalKeyCNN`).
   - Em caso de desacordo (ex.: `Am` vs `Em` ou `Am` vs `C`), exibir na UI a **key principal + top-2/3 alternativas e o nível de confiança** para que o DJ valide rapidamente apenas os casos ambíguos (reduzindo a revisão manual de ~100% para uma pequena fração).
5. **Heurística de modo menor (com cautela):**
   - Para faixas de Hard Techno/Schranz, quando a probabilidade de uma tonalidade menor e da sua relativa maior estão muito próximas (ex.: `Am` vs `C` com margem < 5%), sinalizar explicitamente ou aplicar *tie-breaking* configurável pelo utilizador — tal como o perfil `edmm` faz por conceção.

### 3.3 Mapeamento Completo: Classic ↔ Camelot ↔ Open Key

> **Nota de marca registada:** A designação *Camelot Wheel* é uma marca registada da **Mixed In Key**. O sistema **Open Key** (usado no Traktor) é uma alternativa aberta equivalente geometricamente. Fórmula de conversão: `OpenKey_num = ((Camelot_num − 8) mod 12) + 1` (com `A ↔ m` e `B ↔ d`).

| Classic (Menor) | Camelot | Open Key | Classic (Relativa Maior) | Camelot | Open Key |
| --- | :---: | :---: | --- | :---: | :---: |
| `Abm` / `G#m` | `1A` | `6m` | `B` | `1B` | `6d` |
| `Ebm` / `D#m` | `2A` | `7m` | `F#` / `Gb` | `2B` | `7d` |
| `Bbm` / `A#m` | `3A` | `8m` | `Db` / `C#` | `3B` | `8d` |
| `Fm` | `4A` | `9m` | `Ab` / `G#` | `4B` | `9d` |
| `Cm` | `5A` | `10m` | `Eb` / `D#` | `5B` | `10d` |
| `Gm` | `6A` | `11m` | `Bb` / `A#` | `6B` | `11d` |
| `Dm` | `7A` | `12m` | `F` | `7B` | `12d` |
| `Am` | `8A` | `1m` | `C` | `8B` | `1d` |
| `Em` | `9A` | `2m` | `G` | `9B` | `2d` |
| `Bm` | `10A` | `3m` | `D` | `10B` | `3d` |
| `F#m` / `Gbm` | `11A` | `4m` | `A` | `11B` | `4d` |
| `C#m` / `Dbm` | `12A` | `5m` | `E` | `12B` | `5d` |

*(No relatório do Agente 2 — `02-rekordbox-integracao.md` — confirmar como o Rekordbox representa enharmónicas, ex.: `Dbm` vs `C#m`, `Abm` vs `G#m`, na base de dados.)*

---

## 4. Tabela Comparativa Estruturada

| Motor / Biblioteca | Tipo | Precisão GiantSteps Key (MIREX Weighted) | Velocidade / Paralelização | Licença (Código / Pesos) | Empacotamento Windows | Facilidade de Integração |
| --- | --- | --- | --- | --- | --- | --- |
| **[`deezer/skey`](https://github.com/deezer/skey)** + **[`musetric/skey-onnx`](https://huggingface.co/musetric/skey-onnx)** | DL auto-supervisionado (ChromaNet / VQT) | **71.7%** (60k) / **72.1%** (1M) *(arXiv:2501.12907)* | Rápido em CPU via ONNX Runtime; paralelização multi-core trivial *(benchmark Windows não verificado)* | **MIT** / **MIT** *(uso comercial livre)* | **Excelente** (`skey.onnx` ~0.33 MB + `onnxruntime`; sem PyTorch nem GPU) | **Alta** (Python, Rust `ort`, C++, CLI) |
| **[`a1ex90/MusicalKeyCNN`](https://github.com/a1ex90/MusicalKeyCNN)** (`keynet.pt`) | DL supervisionado (CNN / KeyNet) | **73.51%** (66.72% exata) *(README do repo)* | Moderada em CPU, rápida em GPU; exportável para ONNX *(benchmark Windows não verificado)* | **MIT** (código) / *licença de pesos não verificada* | **Média** (PyTorch é pesado: ~1–2 GB; recomendável exportar para ONNX) | **Média–Alta** (Python / PyTorch ou ONNX) |
| **[`MTG/essentia`](https://github.com/MTG/essentia)** (`KeyExtractor`) | DSP (HPCP + templates `edma`/`edmm`/`bgate`) | `edma`: **67.3%**; `edmm`+pré-proc.: **72.0%** *(Faraldo 2016)* | Muito rápido (C++, multi-processo) | **AGPL-3.0** *(copyleft muito restritivo)* / modelos ML **CC BY-NC-SA 4.0** | **Difícil** (sem wheels Python oficiais em Windows; requer MinGW, WSL ou Docker) | **Baixa em Windows** (Excelente em Linux/macOS) |
| **[`CPJKU/madmom`](https://github.com/CPJKU/madmom)** (`CNNKeyRecognitionProcessor`) | DL supervisionado (ensemble CNN) | **71.0%** *(reportado em arXiv:2501.12907)* | Moderada (CPU, multiprocessing Python) | **BSD** (código) / **CC BY-NC-SA 4.0** *(restrição não comercial)* | **Média–Baixa** (problemas em Python 3.10–3.12 / NumPy; exige instalar de `main` + Cython/MSVC) | **Média** (API Python simples, mas frágil) |
| **[`mixxxdj/libkeyfinder`](https://github.com/mixxxdj/libkeyfinder)** / [`keyfinder-cli`](https://github.com/evanpurkhiser/keyfinder-cli) | DSP (C++11, perfis Sha'ath) | ~60% exata *(weighted exato da v2.2.8 não verificado)* | Muito rápido (C++, leve em CPU) | **GPL-3.0-or-later** *(copyleft)* | **Média** (requer compilar C++ + FFTW3; CLI requer **FFmpeg**) | **Média** (subprocess CLI ou FFI) |
| **[`HLLMR-VENTURES/stratum-dsp`](https://github.com/HLLMR-VENTURES/stratum-dsp)** | DSP (Rust puro, HPCP + perfis Faraldo 2017) | **63.6%** *(MIREX 2017, README/bench do repo)* | Muito rápido (Rust nativo, *rayon* multi-core; fração de segundo/faixa) | **MIT ou Apache-2.0** *(permissiva)* | **Excelente** (binário nativo único; Symphonia opcional sem FFmpeg) | **Alta** em Rust (ou CLI/PyO3) |
| **[`librosa/librosa`](https://github.com/librosa/librosa)** (`chroma_cqt` / `cens` + KS) | DSP (apenas *feature extraction*) | *Não verificado* (sem algoritmo padrão; inferior em EDM) | Moderada (Python/NumPy) | **ISC** *(permissiva)* | **Boa** (`pip install librosa` + `soundfile`) | **Alta** como utilitário, **não** como motor principal |

*Referências de contexto (proprietárias, do README de `a1ex90/MusicalKeyCNN` no GiantSteps Key):* **Mixed In Key 8.3 = 75.70%** (69.37% exata) | **Rekordbox 7.12 = 65.53%** (56.79% exata).

---

## 5. Limitações Técnicas Concretas a Ter em Conta

1. **Armadilha de licenciamento (copyleft e não comercial):**
   - `Essentia` (**AGPL-3.0**), `libKeyFinder` / `keyfinder-cli` (**GPL-3.0**) e os pesos de `madmom` (**CC BY-NC-SA 4.0**) impõem restrições severas caso o projeto evolua para distribuição comercial ou fechada.
   - `S-KEY` (`skey-onnx`), `stratum-dsp` e o código de `MusicalKeyCNN` são permissivos (**MIT / Apache-2.0**).
2. **Armadilha de empacotamento em Windows:**
   - Qualquer motor que dependa de `Essentia` Python nativo, `madmom` antigo, ou `PyTorch` completo no instalador cria grande fricção de build e manutenção em Windows.
   - Um motor baseado em **ONNX Runtime** + descodificação leve (ex.: `soundfile`/Symphonia/FFmpeg embutido) mantém o instalador pequeno e estável.
3. **Lacuna de domínio (EDM genérico ≠ Hard Techno / Schranz):**
   - Nenhum benchmark público publicado testa especificamente Schranz ou Industrial Techno. A diferença entre 72.1% (`S-KEY`) e 73.51% (`MusicalKeyCNN`) em GiantSteps **pode inverter-se** em faixas industriais distorcidas com modo Frígio.
4. **Incerteza nos checkpoints:**
   - Antes de fixar o motor na implementação, confirmar: (a) qual checkpoint (60k vs 1M) está dentro de `musetric/skey-onnx`, e (b) origem e licença dos pesos `keynet.pt` de `a1ex90/MusicalKeyCNN`.

---

## 6. Shortlist Priorizada e Recomendação para a Fase 2

### Top 3 Opções Recomendadas

1. **Opção #1 — `S-KEY` via ONNX (`musetric/skey-onnx` / `deezer/skey`)**
   - **Porquê:** Melhor equilíbrio geral entre precisão de estado da arte aberta (**72.1%** em GiantSteps com 1M de músicas), licença totalmente permissiva (**MIT**), peso mínimo (**~0.33 MB** em ONNX float32 com VQT incluído), zero dependência de PyTorch/GPU e execução limpa em Windows tanto a partir de **Python** (`onnxruntime`) como de **Rust** (`ort`).
   - **Trade-off:** Confirmar se o ficheiro `skey.onnx` corresponde ao modelo de 1M de músicas e testar robustez a *rumble*/distorção pesada.

2. **Opção #2 — `MusicalKeyCNN` (`a1ex90/MusicalKeyCNN`, `keynet.pt`)**
   - **Porquê:** Melhor pontuação aberta verificada no GiantSteps (**73.51%**, apenas ~2.2 p.p. atrás do Mixed In Key 8.3 e ~8 p.p. acima do Rekordbox 7.12). Por ser treinado especificamente com dados EDM (GiantSteps-MTG), tem potencial muito forte para música eletrónica.
   - **Trade-off:** Em PyTorch bruto pesa demais para empacotar em Windows — na prática deve ser **exportado para ONNX** para produção. Verificar licença exata dos pesos/treino.

3. **Opção #3 — `stratum-dsp` (`HLLMR-VENTURES/stratum-dsp`)**
   - **Porquê:** Excelente motor secundário / *cross-check* em **Rust puro** (MIT/Apache-2.0), extremamente rápido, com descodificação de áudio opcional sem FFmpeg (Symphonia) e métricas explícitas de `confidence` e `tonal-clarity`.
   - **Trade-off:** Precisão isolada inferior às CNNs (**63.6%** em GiantSteps — próximo do Rekordbox 7.12). **Não** deve ser o único motor, mas funciona muito bem como validador rápido, extrator de clareza tonal/BPM ou em stack Tauri/Rust.

### Arquitetura de Motor Sugerida para o Arquiteto (Fase 2)

> **Recomendação:** Pipeline **Ensemble Neural em ONNX** (opcionalmente assistido por pré-processamento DSP multi-janela):
>
> - **Motor Principal:** `S-KEY` (`skey.onnx`, MIT) + **Segundo Voto Neural:** `MusicalKeyCNN` (exportado para ONNX, após verificação de licença/pesos).
> - **Apoio DSP (opcional/fase 2b):** Pré-filtragem/ponderação de janelas por energia harmónica/clareza tonal (ex.: usando `stratum-dsp` se o backend for Rust, ou HPSS/`soundfile`+filtros se for Python).
> - **Saída para a App:** Key principal + confiança calibrada (concordância entre os modelos e entropia do softmax) + top-2/3 alternativas para revisão rápida pelo DJ apenas nas faixas ambíguas.
> - **Critério de decisão final:** Na primeira tarefa técnica da Fase 2/MVP, criar um script de benchmark local com **30–50 faixas reais de Hard Techno, Schranz e Industrial Techno** (com keys validadas manualmente/ouvido) para comparar diretamente `S-KEY (ONNX)`, `MusicalKeyCNN`, `stratum-dsp` e o Rekordbox atual.

*(Nota sobre descartados como motor principal: `Essentia` pelos bloqueios de wheels Windows + AGPL-3.0; `madmom` pelas falhas em Python 3.12/NumPy + pesos CC BY-NC-SA 4.0; `libKeyFinder` por GPL-3.0 + menor precisão face às CNNs; `Librosa` por não ter classificador dedicado.)*
