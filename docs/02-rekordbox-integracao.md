# 02 — Integração com Rekordbox (6.x / 7.x) e Mixed in Key

> **Âmbito:** Relatório da Fase 1 (Subagente 2 — Investigador de Integração Rekordbox e Mixed in Key) para o projeto descrito em [briefing-projeto.md](../briefing-projeto.md).
> **Nota de rigor:** Apenas factos, URLs, versões, licenças e comportamentos verificados em fontes públicas estão registados como confirmados. Detalhes internos não confirmados diretamente numa fonte primária estão explicitamente assinalados como **não confirmados / a validar em ambiente real na Fase 2**. Nenhum segredo/chave SQLCipher literal é publicado neste documento.

---

## 1. Como o Rekordbox 6.x e 7.x guardam e atualizam Keys e metadados

O Rekordbox 6 e o Rekordbox 7 (AlphaTheta / Pioneer DJ) armazenam a biblioteca local numa base de dados SQLite encriptada com **SQLCipher** (`master.db`), mantendo em paralelo suporte ao formato de intercâmbio `rekordbox.xml` e, para exportação USB em hardware recente, à base de dados `exportLibrary.db` (Device Library Plus / OneLibrary).

### 1.1 Base de dados `master.db` (SQLite encriptada com SQLCipher)

#### Caminhos por omissão (Windows e macOS)

| Sistema Operativo | Pasta de instalação (binários) | Pasta de dados/configuração e `master.db` |
| --- | --- | --- |
| **Windows** | `C:\Program Files\AlphaTheta\rekordbox 7\` (RB 7; RB 6 e upgrades antigos podem usar caminhos legados `Pioneer`) | `C:\Users\<Utilizador>\AppData\Roaming\Pioneer\rekordbox\` (`%appdata%\Pioneer\rekordbox\`) — nota: algumas referências da comunidade mencionam subpastas `rekordbox6` / `rekordbox7` em setups específicos, mas a pasta padrão documentada pela AlphaTheta/Pioneer DJ permanece sob `Pioneer\rekordbox\`. |
| **macOS** | `/Applications/rekordbox 7/` | `/Users/<Utilizador>/Library/Pioneer/rekordbox/` (`~/Library/Pioneer/rekordbox/`) |

* **Nota AlphaTheta vs. Pioneer DJ:** No Rekordbox 7, a pasta de instalação dos **binários** no Windows passou a usar `AlphaTheta` (`C:\Program Files\AlphaTheta\rekordbox 7\`), mas os **dados do utilizador e `master.db`** continuam em caminhos `Pioneer\rekordbox\` em ambos os sistemas operativos.
* **Ficheiros relevantes na mesma pasta:**
  * `master.db`: base de dados principal (coleção, playlists, cue points, beatgrids, histórico, MyTags).
  * `master.backup.db`, `master.backup.db.1`, `.2`, `.3`: backups rotativos automáticos gerados pelo próprio Rekordbox.
  * `options.json`: ficheiro de configuração do Rekordbox 6/7 que armazena caminhos/parâmetros locais (incluindo o caminho para `master.db`).
  * `rekordbox3.settings`: ficheiro de preferências do utilizador.
  * `share/`: cache de capas (*artwork*) e metadados associados.
* **Localização personalizada:** Se o utilizador moveu a base de dados (p. ex., para disco externo ou cloud) através das preferências do Rekordbox, o caminho real é lido a partir de `options.json` (mecanismo utilizado automaticamente por `pyrekordbox` — `show_config()` / `update_config()`).
* **Fontes:** [AlphaTheta / Pioneer DJ Support](https://alphatheta.com/), [Rekordbox Support](https://rekordbox.com/), [Lexicon DJ Docs](https://www.lexicondj.com/).

> **Contexto adicional — `exportLibrary.db` (OneLibrary / Device Library Plus):**
> A partir do **Rekordbox 6.8** (final de 2023), a Pioneer DJ/AlphaTheta introduziu o formato **Device Library Plus** (`PIONEER/rekordbox/exportLibrary.db` em pens USB), rebatizado para **OneLibrary** no **Rekordbox 7**. Trata-se também de SQLite encriptado com SQLCipher, coexistindo na pen USB com o formato legado `export.pdb` / `exportExt.pdb` (DeviceSQL). Para a nossa app (que atualiza a biblioteca no desktop), o alvo principal é `master.db`, mas convém ter consciência de que alterações só têm efeito na pen USB após nova exportação pelo Rekordbox.

---

#### Mecanismo de encriptação e obtenção da chave SQLCipher

O `master.db` no Rekordbox 6.x e 7.x utiliza **SQLCipher** (SQLite com encriptação transparente AES-256). Não é possível abri-lo com um cliente SQLite padrão sem a chave SQLCipher e os parâmetros adequados.

* **RB 6.0 – 6.6.4 (histórico):** O `pyrekordbox` conseguia localizar e extrair parâmetros/chave localmente a partir do pacote da aplicação Electron (`app.asar`), onde os ficheiros JavaScript estavam legíveis em texto simples.
* **RB 6.6.5+ e 6.7+ (mudança crítica):** A partir do **Rekordbox 6.6.5**, os ficheiros JavaScript internos dentro de `app.asar` passaram a ser compilados em bytecode `.jsc` em vez de texto simples. Isso **partiu a extração automática local em texto simples**. Como contorno, o `pyrekordbox` introduziu o comando CLI:
  ```bash
  python -m pyrekordbox download-key
  ```
  que descarrega e guarda em cache a chave necessária a partir de fontes mantidas pela comunidade.
* **RB 7.0+ e 7.1+:** O `master.db` continua encriptado com SQLCipher. Bibliotecas como `pyrekordbox` (com suporte testado documentado até `7.0.9`) e `rbox` continuam a suportar abertura de `master.db` com a chave configurada/obtida; se a extração automática falhar após um patch recente, o `pyrekordbox` permite passar a chave explicitamente:
  ```python
  from pyrekordbox import Rekordbox6Database
  db = Rekordbox6Database(key="<CHAVE_SQLCIPHER>")
  ```
* **Alternativa por inspeção de memória (caso futuro):** Utilitários da comunidade como [`Bide-UK/rekordlocksmith`](https://github.com/Bide-UK/rekordlocksmith) (licença MIT) usam debugger (LLDB em macOS) para capturar a chave em memória durante o arranque do processo do Rekordbox.
* **Dependência de binários:** Em Python, é necessário `sqlcipher3` / `sqlcipher3-wheels` (ou `python3 -m pyrekordbox install-sqlcipher`). Em Windows, a compilação manual de extensões C do SQLCipher costuma falhar sem *wheels* pré-compiladas.
* **Nota de segurança/conformidade:** Versão exata dos PRAGMAs SQLCipher 4 (ex.: `cipher_page_size`, `kdf_iter`, etc.) usados em cada subversão específica do RB 7.1/7.2 **não foi confirmada diretamente** numa especificação oficial da AlphaTheta e depende da implementação interna do `pyrekordbox` / `rbox`. Não se deve assumir que a chave ou parâmetros permanecerão imutáveis em futuras atualizações do Rekordbox 7.x.

---

#### Tabelas e colunas relevantes em `master.db`

As tabelas internas do Rekordbox 6/7 seguem o prefixo `djmd*` (mapeadas como modelos SQLAlchemy no `pyrekordbox`, p. ex. `DjmdContent`):

| Tabela / Coluna | Papel | Estado de confirmação |
| --- | --- | --- |
| `djmdContent` (modelo `DjmdContent`) | Tabela principal de faixas/coleção (título, artista, álbum, caminho, duração, BPM, key, flags de serviço, etc.). | **Confirmado** (`pyrekordbox` / `master.db`). |
| `djmdContent.ID` | Chave primária da faixa. | **Confirmado**. |
| `djmdContent.Title` | Título da faixa. | **Confirmado**. |
| `djmdContent.ArtistID` / `AlbumID` | Chaves estrangeiras para artista e álbum. | **Confirmado**. |
| `djmdContent.KeyID` | Chave estrangeira que liga a faixa à entrada de tonalidade na tabela `djmdKey`. | **Confirmado**. |
| `djmdContent.ServiceID` | Indica se a faixa é local (`0`) ou proveniente de um serviço de streaming externo (ex.: Beatport, Beatsource, SoundCloud, TIDAL). | **Confirmado** (valores exatos por serviço em RB 7.1+ com Apple Music/Spotify **não confirmados** — validar no `master.db` real). |
| `djmdContent.usn` e `djmdContent.rb_local_usn` | *Update Sequence Numbers* usados pelo Rekordbox para rastrear alterações locais, sincronizações e exportações. | **Confirmado**. |
| `djmdContent.created_at` e `djmdContent.updated_at` | Timestamps de criação e atualização do registo. | **Confirmado**. |
| `djmdKey` | Tabela de lookup de tonalidades musicais (~24 linhas cobrindo escalas maiores e menores). | **Confirmado** a existência e relação com `KeyID`. |
| `djmdKey.ID` / `djmdKey.ScaleName` | Identificador da tonalidade e nome da escala (referenciados em exemplos de SQL/ORM). | **Parcialmente confirmado** — a estrutura exata completa (todas as colunas, mapeamento 1..24 para Classic vs. Camelot e se `djmdKey` é imutável por omissão) deve ser **inspecionada diretamente numa `master.db` real** na Fase 2. |
| `agentRegistry` | Tabela interna de registo/estado que mantém contadores sequenciais locais (referenciado `int_1` na comunidade como contador relacionado com `rb_local_usn`). | **Parcialmente confirmado** — o nome exacto da linha/chave em `agentRegistry` para incrementar o USN em RB 6/7 e se `pyrekordbox` o atualiza automaticamente em `db.commit()` **não está confirmado na documentação indexada** e tem de ser verificado no código-fonte da versão instalada do `pyrekordbox` / `rbox` na Fase 2. |

> **Observação importante:** Ferramentas comunitárias que fazem *diff* sobre `master.db` (como `koraysels/rekordbox-library-fixer`) notam que o Rekordbox atualiza agressivamente `usn`, `rb_local_usn`, `created_at` e `updated_at` em operações de escrita/exportação. No sentido inverso, ao **escrever** diretamente em `master.db`, atualizar `KeyID` sem incrementar corretamente o USN (`rb_local_usn` / `agentRegistry`) e `updated_at` cria risco de o Rekordbox ou o Cloud Library Sync **ignorar ou sobrescrever** a alteração.

---

#### Particularidades de Cloud Library Sync e serviços de streaming

1. **Cloud Library Sync (Dropbox e Google Drive):**
   * O Rekordbox 6 e 7 separam a sincronização em duas camadas:
     * **Metadados (`master.db`):** sincronizados pelos servidores da AlphaTheta (playlists, cue points, beatgrids, keys, ratings).
     * **Ficheiros de áudio:** sincronizados pela cloud do utilizador (**Dropbox** — suporte completo incl. *CloudDirectPlay* em hardware como CDJ-3000/XDJ-AZ; **Google Drive** — adicionado desde o RB 6.6.2, mas com limitações históricas face ao Dropbox em *CloudDirectPlay*).
   * **Risco crítico de conflito/overwrite:** Alterações diretas em `master.db` enquanto o Cloud Library Sync está ativo (ou com relógio de sistema dessincronizado / múltiplos computadores em edição simultânea) podem causar *race conditions*, corrupção, bloqueio ou **reversão silenciosa** das keys se a nuvem considerar o estado remoto mais recente.
   * **Boa prática:** Antes de qualquer escrita direta em `master.db`, o utilizador deve fechar o Rekordbox e pausar a sincronização (*Pause sync*); após a escrita, garantir que os campos USN/timestamp ficam coerentes para que a alteração propague no próximo ciclo de sync (validar comportamento real numa biblioteca com Cloud Library Sync ativo na Fase 2).

2. **Faixas de streaming (estado atualizado em 2025/2026):**
   * **Serviços suportados no Rekordbox 6/7:** Beatport Streaming, Beatsource Streaming, SoundCloud Go+ e TIDAL.
   * **Novidades confirmadas no Rekordbox 7:**
     * **Apple Music:** integrado no **Rekordbox 7.1.0** (início de 2025), com suporte a *StreamingDirectPlay* em hardware compatível (ex.: XDJ-AZ, OMNIS-DUO).
     * **Spotify (Premium):** reintroduzido no **Rekordbox 7** em setembro de 2025 (macOS/Windows) e dezembro de 2025 (iOS/Android).
   * **Implicação para a nossa app:** Faixas de streaming **não têm ficheiro de áudio local acessível/editável** (não podem receber tags ID3/Vorbis nem ser lidas pelo motor de análise de áudio local sem violar DRM/termos de serviço). Na tabela `djmdContent`, têm `ServiceID != 0`. Portanto, a nossa app deve **filtrar e ignorar explicitamente** faixas de streaming (`ServiceID != 0`) durante a análise e escrita.

---

### 1.2 Mecanismo `rekordbox.xml` (export / import)

#### Estrutura XML para Key (`Tonality`)

O ficheiro `rekordbox.xml` segue o formato oficial `DJ_PLAYLISTS` da Pioneer DJ / AlphaTheta, com dois ramos principais: `<COLLECTION>` (nós `<TRACK>`) e `<PLAYLISTS>` (nós `<NODE>`).

A tonalidade é guardada no atributo **`Tonality`** (string UTF-8) do elemento `<TRACK>`:

```xml
<DJ_PLAYLISTS Version="1.0.0">
  <COLLECTION Entries="1">
    <TRACK TrackID="1"
           Name="Exemplo Hard Techno"
           Artist="Artista"
           Album="EP"
           Genre="Hard Techno"
           Kind="WAV File"
           Size="52000000"
           TotalTime="300"
           AverageBpm="150.00"
           BitRate="1411"
           SampleRate="44100"
           Rating="0"
           Location="file://localhost/C:/Music/exemplo.wav"
           Tonality="8A">
      <TEMPO Inizio="0.098" Bpm="150.00" Metro="4/4" Battito="1"/>
      <POSITION_MARK Name="" Type="0" Start="0.098" Num="-1"/>
    </TRACK>
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="0"/>
  </PLAYLISTS>
</DJ_PLAYLISTS>
```

* **Atributo opcional:** Se a faixa não tiver key analisada, `Tonality` pode surgir vazio (`Tonality=""`) ou omitido.
* **Formato esperado (Classic vs. Alphanumeric):**
  * Nas preferências do Rekordbox (`Preferences > View > Key display format`), o utilizador escolhe entre **Classic** (ex.: `Am`, `C`, `F#m`, `Eb`) e **Alphanumeric** (notação Camelot, ex.: `8A`, `8B`, `11A`).
  * Quando o Rekordbox analisa nativamente, guarda o ID interno na `djmdKey` e traduz dinamicamente entre Classic e Alphanumeric na interface.
  * Ao importar de `rekordbox.xml`, o parser aceita a string literal presente em `Tonality` (ex.: `8A`, `Am` ou Open Key `8m`). Contudo, há relatos recorrentes de:
    * strings fora do dicionário esperado (p. ex. `8m` ou falta de zero à esquerda na ordenação, como `1A`, `10A`, `2A`) causarem problemas de exibição/ordenação;
    * conflito entre a string gravada no XML e o modo global `Classic` vs. `Alphanumeric` selecionado no Rekordbox (obrigando por vezes a alternar o *Key display format* ou a forçar reanálise só de `Key` — o que substituiria a key externa!).

---

#### Limitações e bugs conhecidos no RB 6 e RB 7 ao reimportar XML

1. **Bug persistente de recusa de sobrescrita (RB 5.6.1+ → RB 6.x e RB 7.x):**
   * Desde o Rekordbox 5.6.1 (mantendo-se no RB 6 e RB 7), existe um bug bem documentado pela comunidade (Lexicon DJ, Mixo, fóruns Pioneer/AlphaTheta): **ao reimportar uma playlist ou XML contendo faixas que já existem na coleção principal, o Rekordbox ignora silenciosamente as atualizações de metadados (incluindo `Tonality`/Key, cues, etc.)** para esses caminhos de ficheiro já existentes.
   * *Contorno manual ("Force Import"):* Navegar na árvore `rekordbox.xml`, selecionar todas as faixas (`Ctrl+A` / `Cmd+A`), clicar com o botão direito e escolher **Import to Collection**. Ainda assim, a experiência é manual, lenta em bibliotecas grandes e inconsistente com certas propriedades internas.
2. **Perigo de apagar e reimportar faixas:**
   * A solução ingénua frequentemente sugerida (apagar as faixas da coleção e reimportá-las via XML) é **inaceitável** para os requisitos deste projeto porque o Rekordbox guarda cues, loops, beatgrids, **MyTags**, **Play Count** e **Histórico** em `master.db` ligados ao `ID` interno da faixa e ao caminho exato. Apagar a faixa destrói esse registo:
     * **Play Count e Histórico:** repostos a zero / desligados da faixa;
     * **MyTags:** perdidas (a menos que tenham sido previamente gravadas em tags de ficheiro — o que não acontece de forma fiável para tudo);
     * **Playlists:** a faixa desaparece das playlists existentes se não forem também reconstruídas fielmente via XML;
     * **Cue points e beatgrids:** perdidos caso o XML não seja um espelho exato e completo de toda a informação da `master.db` (e mesmo assim certos flags proprietários podem perder-se na conversão ida-e-volta).
3. **Lentidão e cache:** Importações XML grandes são significativamente mais lentas do que acesso direto à BD, e o Rekordbox faz cache do XML (exigindo *Refresh* manual na árvore XML).

---

## 2. Bibliotecas e ferramentas ativas no GitHub

| Repositório (`owner/repo`) | URL | Linguagem | Licença | Papel e estado face a RB 6/7 |
| --- | --- | --- | --- | --- |
| **`dylanljones/pyrekordbox`** | https://github.com/dylanljones/pyrekordbox | Python | **MIT** | Biblioteca Python de referência para Rekordbox (v5/v6/v7). Lê e escreve `master.db` (SQLCipher via SQLAlchemy), XML, `ANLZ`, My-Settings e Device Library Plus (`exportLibrary.db`). Versão estável mais recente encontrada: **`v0.5.0`** (tags `0.5.x`). Testada até RB **`7.0.9`** (e `6.7.7`, `5.8.6`). Nota do próprio autor: o desenvolvimento de grandes novas funcionalidades está a transitar para o **`rbox`**, embora a manutenção continue. |
| **`dylanljones/rbox`** | https://github.com/dylanljones/rbox | Rust (+ bindings Python e JS) | **GPL-3.0** | Sucessor de alto desempenho do `pyrekordbox` pelo mesmo autor. Suporta leitura **e atualização (write)** de `master.db` (v6/v7), OneLibrary (`exportLibrary.db`), DeviceSQL (`.pdb`), `ANLZ`, My-Setting e XML. Não cria uma `master.db` do zero. Versão encontrada em crates.io/PyPI: **`0.3.2`**. **Atenção à licença GPL-3.0** se a nossa app for proprietária/comercial. |
| **`Holzhaus/rekordcrate`** | https://github.com/Holzhaus/rekordcrate | Rust | **MPL-2.0** | Parser de exportações USB do Rekordbox (`.pdb`, `.anlz`, `*SETTING.DAT`). Excelente referência para ficheiros de análise/USB, mas **não foca em `master.db` encriptada** de desktop RB 6/7. |
| **`Deep-Symmetry/crate-digger`** | https://github.com/Deep-Symmetry/crate-digger | Java | Multi-licença (**GPL-3.0 / LGPL-2.0 / MIT** conforme componente) | Focado em obter/fazer parsing de exportações Rekordbox (`.pdb` / `.anlz`) e integração DJ Link em hardware. Não é focado em editar `master.db`. |
| **`Marekkon5/onetagger`** | https://github.com/Marekkon5/onetagger | Rust / Vue.js / Quasar | **GPL-3.0** | Tagger multiplataforma para DJs (vai buscar metadados/artwork/audio features a Beatport, Discogs, Traxsource, Spotify, MusicBrainz, Juno). Escreve diretamente em tags de áudio (não edita `master.db`). |
| **`evanpurkhiser/keyfinder-cli`** | https://github.com/evanpurkhiser/keyfinder-cli | C++ (CMake) | **GPL-3.0-or-later** | Wrapper CLI leve sobre `libkeyfinder` para deteção de tonalidade em lote (saída Standard, Camelot, Open Key). Nota: o nome correto do repositório é `evanpurkhiser/keyfinder-cli` (não `evansm7/keyfinder-cli`). |
| **`mixxxdj/libkeyfinder`** | https://github.com/mixxxdj/libkeyfinder | C++ | **GPL-3.0-or-later** | Biblioteca core de deteção de key originalmente criada em `ibrahimshaath/KeyFinder`, mantida pela equipa do Mixxx desde 2020. |
| **`xsco/libdjinterop`** | https://github.com/xsco/libdjinterop | C++ | **LGPL-3.0** | Interoperabilidade entre formatos de bibliotecas DJ (Engine DJ e Rekordbox/OneLibrary `exportLibrary.db`). |
| **`koraysels/rekordbox-library-fixer`** | https://github.com/koraysels/rekordbox-library-fixer | Electron / React (JS/TS) | **Licença personalizada não-comercial** | App desktop open-source que edita diretamente `master.db` para corrigir caminhos em falta, duplicados e entradas mortas. Boa referência arquitetural para lidar com `master.db`, `usn`/`rb_local_usn` e UI de segurança, **mas proibida para uso comercial/reempacotamento**. |
| **`Bide-UK/rekordlocksmith`** | https://github.com/Bide-UK/rekordlocksmith | Script / LLDB (macOS) | **MIT** | Utilitário para extrair a chave SQLCipher de encriptação da `master.db` a partir da memória do processo do Rekordbox no macOS. |

### Notas técnicas adicionais sobre `dylanljones/pyrekordbox`

* **Acesso a `master.db`:** Classe `Rekordbox6Database` (ou `MasterDatabase`, conforme versão/alias na API). Usa SQLAlchemy + SQLCipher (`sqlcipher3` / `sqlcipher3-wheels`).
* **Persistência:** Alterações em objetos ORM (`content = db.get_content()[0]`, etc.) **não são gravadas automaticamente**; é obrigatório chamar explicitamente `db.commit()`.
* **Concorrência / bloqueio:** O Rekordbox tem de estar **completamente fechado** antes de escrever em `master.db`. Escrever com o Rekordbox aberto gera risco grave de bloqueio ou corrupção.
* **Issues relevantes conhecidas em RB 6.x / 7.x:**
  * **Issue #181** (*Auto DB Key extraction for Rekordbox 6 (>6.6.5) and 7*): documenta o impacto da compilação `.jsc` no RB 6.6.5+ e a necessidade do fluxo `download-key` / chave explícita no RB 7.
  * **Issue #174** (operações em RB 7.1.x, p. ex. restrições ao apagar playlists): alerta que alterações menores no esquema/regras do RB 7.1+ podem quebrar operações de escrita mais complexas no `pyrekordbox` — embora atualizar um único campo escalar (`KeyID` em `djmdContent`) seja muito menos intrusivo do que apagar/criar playlists.
* **Conclusão de licenciamento para a Fase 2:** `pyrekordbox` (**MIT**) é muito mais permissivo do que `rbox` (**GPL-3.0**) se a app tiver ambição de distribuição fechada/comercial. Se o projeto for open-source GPL-3.0, `rbox` torna-se uma alternativa muito forte pela performance e suporte unificado Rust/Python/JS.

---

## 3. Como o Mixed in Key e ferramentas comparáveis integram com o Rekordbox

### 3.1 Mixed in Key (10 / 11 / 11 Pro)

O fluxo oficial recomendado pela Mixed In Key para **Rekordbox 6 e 7** **não escreve diretamente em `master.db`**; separa os dados em dois canais:

1. **Canal 1 — Tags de áudio + "Reload Tags" (Keys, Energy Level, Comments):**
   * O utilizador importa primeiro as faixas no Rekordbox e deixa o Rekordbox analisar beatgrids/BPM (desativando a análise nativa de `Key` em `Preferences > Analysis > Track Analysis` para evitar sobrescrita acidental).
   * O Mixed In Key analisa os ficheiros e escreve as tags (`InitialKey` / `TKEY` e, opcionalmente, `Comments` com Energy Level / Key) diretamente nos ficheiros de áudio.
   * No Rekordbox, o utilizador seleciona as faixas, clica com o botão direito e escolhe **Reload Tags**.
2. **Canal 2 — Bridge `rekordbox.xml` (Cue Points):**
   * O utilizador exporta `rekordbox.xml` (`File > Export Collection in XML Format`), configura o caminho no Mixed In Key, analisa e exporta os cue points (playlist `MIK Cue Points`) para esse XML.
   * No Rekordbox, faz *Refresh* na árvore `rekordbox.xml` e importa a playlist/faixas para fundir os cue points (com confirmação manual).
* **Nota sobre ferramentas complementares:** Em macOS, alguns utilizadores recorrem a utilitários externos como o ReCK (*Rekordbox Cue and Key Tool*) para reduzir os passos manuais do XML.
* **Limitação crítica para `.wav`:** Como o formato WAV (RIFF) tem suporte historicamente pobre/não-uniforme para `TKEY`/`InitialKey`, o Rekordbox falha frequentemente ao puxar a key de ficheiros `.wav` via *Reload Tags*, levando muitos DJs a depender do campo `Comments` (`ICMT`) ou a converter para AIFF/FLAC.

### 3.2 Lexicon DJ

O **Lexicon DJ** suporta dois métodos com Rekordbox 6 e 7:

1. **Direct Sync (`master.db`) — método recomendado pelo Lexicon para RB 6/7:**
   * Liga-se e escreve diretamente em `master.db` com o Rekordbox fechado.
   * **Vantagens:** Muito mais rápido que XML; contorna o bug de reimportação XML do RB 6/7; preserva e transfere cues, loops, beatgrids e keys de forma completa; ajusta até preferências de análise do Rekordbox (ex.: desativando reanálise de BPM/Grid) para evitar sobrescritas acidentais.
   * **Requisito:** Rekordbox fechado + backup prévio recomendado.
2. **Método XML (legado / fallback):**
   * Necessário para Rekordbox 5 ou para quem não quer tocar em `master.db`, mas sofre dos mesmos problemas de lentidão, passos manuais e limitações de metadados do XML.

### 3.3 KeyFinder e OneTagger

* **KeyFinder** (`ibrahimshaath/KeyFinder` / `mixxxdj/libkeyfinder` / `evanpurkhiser/keyfinder-cli`): escreve tonalidades nas tags dos ficheiros de áudio (ou devolve a key por CLI). Tal como referido no briefing, no fluxo típico com Rekordbox não altera `master.db` diretamente — para `.wav` ou quando o Rekordbox ignora `TKEY`, obriga a escrever a key em `Comments` ou a atualizar o campo `Key` manualmente no Rekordbox.
* **OneTagger** (`Marekkon5/onetagger`): escreve metadados diretamente nos cabeçalhos dos ficheiros de áudio (MP3, FLAC, M4A, AIFF, etc.). Não possui integração direta com `master.db`. Para atualizar faixas já importadas no Rekordbox é necessário usar **Reload Tags**, com o risco de sobrescrever edições manuais de título/artista/género/comentários feitas dentro do Rekordbox (e com as mesmas limitações de `.wav`).

---

### 3.4 Comparação das 3 abordagens de escrita no Rekordbox

| Critério | 1. Escrita direta em `master.db` | 2. Ficheiro `rekordbox.xml` | 3. Tags de áudio + "Reload Tags" |
| --- | --- | --- | --- |
| **Intervenção manual do utilizador** | **Nenhuma** (basta fechar o RB antes e reabrir depois) | **Alta** (exportar/apontar XML, *Refresh*, selecionar tudo, *Import to Collection*, confirmar) | **Média** (selecionar faixas e clicar *Reload Tags* no RB) |
| **Velocidade em lote** | **Muito rápida** (SQLite local) | **Lenta** em bibliotecas grandes | **Média/Lenta** (RB relê ficheiros do disco) |
| **Suporte a `.wav`** | **Total** (atualiza `djmdContent.KeyID` na BD, **não toca no ficheiro `.wav`**) | **Total** (lê `Tonality` do XML, **se** o bug de reimportação for contornado) | **Problemático / Frágil** (Rekordbox frequentemente não lê `TKEY`/`InitialKey` em WAV; apenas `Comment`/`ICMT` é mais fiável) |
| **Exibição Classic vs. Alphanumeric (Camelot)** | **Nativa e perfeita** (usa o `KeyID` da `djmdKey`; alternar preferência no RB continua a funcionar) | **Frágil** (depende da string literal em `Tonality` e do formato selecionado no RB; risco de ordenação `1A, 10A, 2A`) | **Mista** (depende do tagger e do formato gravado em `TKEY`; pode não respeitar dinamicamente o toggle Classic/Alphanumeric) |
| **Sobrescrita de keys existentes** | **Controlável com precisão** (só atualiza `KeyID` das faixas escolhidas pelo utilizador) | **Bug grave no RB 6/7** (ignora silenciosamente metadados de faixas já existentes ao importar playlist) | **Sobrescreve todas as tags lidas do ficheiro** (pode reverter edições manuais de título, artista, género ou comentário feitas no RB) |
| **Preservação de cue points, beatgrids e waveforms** | **Total** (não altera tabelas de cues/ANLZ nem obriga a reanalisar) | **Arriscada** se o utilizador apagar/reimportar (perde cues, MyTags, play count e histórico) | **Total** para cues/beatgrids/waveforms (mas perigoso para outros campos de texto editados só no RB) |
| **Risco de corrupção da biblioteca** | **Alto se mal implementado** (exige RB fechado, backup obrigatório, SQLCipher válido e gestão correta de `USN`/`updated_at`) | **Baixo** para a BD (a menos que o utilizador apague faixas manualmente) | **Baixo para `master.db`**, mas **modifica ficheiros originais** (risco se o writer de tags corromper `.wav` ou outros cabeçalhos) |
| **Dependência de atualizações do RB / SQLCipher** | **Sim** (chave SQLCipher e esquema `master.db` podem mudar em RB 7.x+) | **Não** (formato XML é estável há anos) | **Não** (usa tags padrão de ficheiro) |
| **Compatibilidade com Cloud Library Sync** | **Exige cuidado** (pausar sync + atualizar `rb_local_usn`/`updated_at` corretamente) | Funciona após import manual | Funciona após *Reload Tags* manual |

---

## 4. Recomendações e alertas técnicos concretos para a Fase 2

1. **Abordagem primária recomendada: Escrita direta em `master.db` (estilo Lexicon Direct Sync), opcionalmente complementada por escrita de tags (opt-in) apenas para formatos seguros (`.mp3`, `.flac`, `.aiff`).**
   * É a **única** abordagem que cumpre simultaneamente os três requisitos críticos do [briefing-projeto.md](../briefing-projeto.md):
     * zero intervenção manual track a track;
     * suporte impecável a `.wav` (pois nunca necessita de mexer nos cabeçalhos RIFF/ID3 do `.wav` para o Rekordbox ver a `Key`);
     * preservação absoluta de cue points, beatgrids, waveforms, MyTags, play counts e histórico.
   * **Manter `rekordbox.xml` apenas como modo de fallback/exportação secundária** (por exemplo, se uma futura versão do Rekordbox 7.x partir a extração/desencriptação SQLCipher de `master.db`).

2. **Escolha da biblioteca base (`pyrekordbox` vs. `rbox`):**
   * **[`dylanljones/pyrekordbox`](https://github.com/dylanljones/pyrekordbox) (MIT, `v0.5.0`):** melhor escolha se o backend for em Python e quiserem flexibilidade total de licença. Validar compatibilidade real com a versão exata de Rekordbox instalada pelo utilizador (a compatibilidade publicada está testada até **`7.0.9`**; há issues como a #174 em **`7.1.x`**).
   * **[`dylanljones/rbox`](https://github.com/dylanljones/rbox) (GPL-3.0, `0.3.2`):** melhor escolha se o backend for em Rust/Tauri (ou Python/JS com bindings nativos) **e** a licença **GPL-3.0** for aceitável para o projeto. Evita dores de cabeça com instalação de `sqlcipher3-wheels` em Windows.
   * **Não copiar código de [`koraysels/rekordbox-library-fixer`](https://github.com/koraysels/rekordbox-library-fixer)** devido à licença personalizada não-comercial — usar apenas como referência concetual.

3. **Checklist obrigatório de validação técnica na Fase 2 (antes de escrever em produção):**
   * **Inspeção real de `djmdKey` e `agentRegistry`:** Abrir uma cópia de teste (backup) da `master.db` real do utilizador (RB 6.x e RB 7.x mais recente) para confirmar:
     * todas as colunas de `djmdKey` e o mapeamento exato `KeyID` ↔ tonalidade Classic/Camelot (24 tonalidades + valor "sem key");
     * o mecanismo exato de incremento de `rb_local_usn` / `usn` / `agentRegistry` e `updated_at` executado pelo `commit()` do `pyrekordbox` ou `rbox`;
     * se a versão mais recente do Rekordbox 7 (7.1+ / 7.2+) aceita a chave SQLCipher obtida via `pyrekordbox download-key` sem alterações.
   * **Filtro de streaming:** Identificar os valores reais de `ServiceID` em `djmdContent` (Beatport, Beatsource, SoundCloud, TIDAL, Apple Music no RB 7.1.0+, Spotify no RB 7 2025+) e excluir sempre registos com `ServiceID != 0`.
   * **Deteção de execução e Cloud Sync:**
     * Bloquear qualquer tentativa de escrita se o processo do Rekordbox estiver aberto (verificar processos Windows/macOS).
     * Avisar/exigir confirmação quando Cloud Library Sync (Dropbox/Google Drive) estiver ativo e recomendar *Pause sync* durante a escrita.
   * **Alteração mínima e atómica:**
     * Fazer backup completo (com hash/verificação de integridade e opção de rollback de 1 clique) de `master.db` (e WAL/SHM se existirem) **antes** de abrir em modo escrita.
     * Alterar **exclusivamente** os campos estritamente necessários em `djmdContent` (`KeyID`, mais campos de controlo `rb_local_usn` / `updated_at` confirmados) dentro de uma única transação SQLite — **nunca** tocar em tabelas de playlists, cue points, histórico ou ficheiros `ANLZ`.
     * Mostrar sempre um modo *dry-run* (pré-visualização: faixa, key atual no Rekordbox, nova key detetada, confiança/estado) antes de confirmar a gravação.
   * **Não tocar em `.wav` no disco por omissão:** Se vier a existir uma opção secundária "Gravar também nas tags dos ficheiros", mantê-la **desativada por omissão** para `.wav` (e documentar o risco de *Reload Tags* sobrescrever edições manuais feitas no Rekordbox).

---

## 5. Fontes e referências verificadas

* [`dylanljones/pyrekordbox`](https://github.com/dylanljones/pyrekordbox) — Repositório principal, releases (`v0.5.0`), licença MIT, issues (#174, #181).
* [`dylanljones/rbox`](https://github.com/dylanljones/rbox) — Sucessor em Rust com bindings Python/JS (`0.3.2`, GPL-3.0).
* [`Holzhaus/rekordcrate`](https://github.com/Holzhaus/rekordcrate) — Parser Rust de exportações USB (MPL-2.0).
* [`Deep-Symmetry/crate-digger`](https://github.com/Deep-Symmetry/crate-digger) — Parser Java de exportações Rekordbox / DJ Link (multi-licença GPL-3.0 / LGPL-2.0 / MIT).
* [`Marekkon5/onetagger`](https://github.com/Marekkon5/onetagger) — Tagger multiplataforma para DJs (GPL-3.0).
* [`evanpurkhiser/keyfinder-cli`](https://github.com/evanpurkhiser/keyfinder-cli) — CLI sobre `libkeyfinder` (GPL-3.0-or-later).
* [`mixxxdj/libkeyfinder`](https://github.com/mixxxdj/libkeyfinder) — Biblioteca core C++ de deteção de key (GPL-3.0-or-later).
* [`xsco/libdjinterop`](https://github.com/xsco/libdjinterop) — Biblioteca C++ de interoperabilidade de BDs DJ / OneLibrary (LGPL-3.0).
* [`koraysels/rekordbox-library-fixer`](https://github.com/koraysels/rekordbox-library-fixer) — App Electron para reparação direta de `master.db` (licença não-comercial).
* [`Bide-UK/rekordlocksmith`](https://github.com/Bide-UK/rekordlocksmith) — Utilitário LLDB/macOS para extração da chave SQLCipher (MIT).
* Documentação oficial Rekordbox / AlphaTheta (`Tonality` XML, caminhos, Cloud Library Sync, Apple Music RB 7.1.0, Spotify 2025, OneLibrary / Device Library Plus): [rekordbox.com](https://rekordbox.com/) e [alphatheta.com](https://alphatheta.com/).
* Fluxo oficial Mixed In Key ↔ Rekordbox (*Reload Tags* + `rekordbox.xml`): [mixedinkey.com](https://mixedinkey.com/).
* Direct Sync vs. XML no Rekordbox 6/7 e bug de reimportação XML: [lexicondj.com](https://www.lexicondj.com/) e [mixo.dj](https://www.mixo.dj/).
