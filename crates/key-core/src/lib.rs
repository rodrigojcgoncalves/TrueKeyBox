use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Mode {
    Major,
    Minor,
}

/// Representacao canonica independente da notacao de exibicao:
/// `tonic` em 0..=11 (C=0, C#/Db=1, ..., B=11) e `mode`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "CanonicalKeyWire")]
pub struct CanonicalKey {
    tonic: u8,
    pub mode: Mode,
}

#[derive(Deserialize)]
struct CanonicalKeyWire {
    tonic: u8,
    mode: Mode,
}

impl TryFrom<CanonicalKeyWire> for CanonicalKey {
    type Error = String;

    fn try_from(raw: CanonicalKeyWire) -> Result<Self, Self::Error> {
        Self::new(raw.tonic, raw.mode).ok_or_else(|| {
            format!(
                "tonica canonica fora dos limites (esperado 0..=11, obtido {})",
                raw.tonic
            )
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum KeyStyle {
    Camelot,
    Classic,
    OpenKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum HarmonicRelation {
    Exact,
    Fifth,
    Relative,
    Parallel,
    Other,
}

// Tabelas indexadas por tonic (0=C, 1=C#/Db, ..., 11=B)
const CAMELOT_MAJOR: [&str; 12] = [
    "8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B",
];
const CAMELOT_MINOR: [&str; 12] = [
    "5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A",
];
// Exatas 24 strings Classic da tabela djmdKey real do Rekordbox 7.2.18
const CLASSIC_MAJOR: [&str; 12] = [
    "C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B",
];
const CLASSIC_MINOR: [&str; 12] = [
    "Cm", "Dbm", "Dm", "Ebm", "Em", "Fm", "F#m", "Gm", "Abm", "Am", "Bbm", "Bm",
];
const OPEN_KEY_MAJOR: [&str; 12] = [
    "1d", "8d", "3d", "10d", "5d", "12d", "7d", "2d", "9d", "4d", "11d", "6d",
];
const OPEN_KEY_MINOR: [&str; 12] = [
    "10m", "5m", "12m", "7m", "2m", "9m", "4m", "11m", "6m", "1m", "8m", "3m",
];

// Ordem oficial deezer/skey (skey/key_detection.py @ 918b83d2) e musetric/skey-onnx/config.json:
// 0..11 = A Major..G# Major (tonicas 9,10,11,0..8), 12..23 = B minor..Bb minor (tonicas 11,0..10)
const SKEY_ORDER: [(u8, Mode); 24] = [
    (9, Mode::Major), (10, Mode::Major), (11, Mode::Major), (0, Mode::Major),
    (1, Mode::Major), (2, Mode::Major), (3, Mode::Major), (4, Mode::Major),
    (5, Mode::Major), (6, Mode::Major), (7, Mode::Major), (8, Mode::Major),
    (11, Mode::Minor), (0, Mode::Minor), (1, Mode::Minor), (2, Mode::Minor),
    (3, Mode::Minor), (4, Mode::Minor), (5, Mode::Minor), (6, Mode::Minor),
    (7, Mode::Minor), (8, Mode::Minor), (9, Mode::Minor), (10, Mode::Minor),
];

impl CanonicalKey {
    pub fn new(tonic: u8, mode: Mode) -> Option<Self> {
        (tonic < 12).then_some(Self { tonic, mode })
    }

    pub fn tonic(self) -> u8 {
        self.tonic
    }

    pub fn to_camelot(self) -> &'static str {
        let idx = usize::from(self.tonic % 12);
        match self.mode {
            Mode::Major => CAMELOT_MAJOR.get(idx).copied().unwrap_or("?"),
            Mode::Minor => CAMELOT_MINOR.get(idx).copied().unwrap_or("?"),
        }
    }

    pub fn to_classic(self) -> &'static str {
        let idx = usize::from(self.tonic % 12);
        match self.mode {
            Mode::Major => CLASSIC_MAJOR.get(idx).copied().unwrap_or("?"),
            Mode::Minor => CLASSIC_MINOR.get(idx).copied().unwrap_or("?"),
        }
    }

    pub fn to_open_key(self) -> &'static str {
        let idx = usize::from(self.tonic % 12);
        match self.mode {
            Mode::Major => OPEN_KEY_MAJOR.get(idx).copied().unwrap_or("?"),
            Mode::Minor => OPEN_KEY_MINOR.get(idx).copied().unwrap_or("?"),
        }
    }

    pub fn relation_to(self, reference: Self) -> HarmonicRelation {
        if self == reference {
            return HarmonicRelation::Exact;
        }
        let a = self.tonic % 12;
        let b = reference.tonic % 12;
        let diff = (a + 12 - b) % 12;
        if self.mode == reference.mode && (diff == 5 || diff == 7) {
            return HarmonicRelation::Fifth;
        }
        if self.mode != reference.mode {
            let is_relative = match reference.mode {
                Mode::Major => (b + 12 - a) % 12 == 3,
                Mode::Minor => diff == 3,
            };
            if is_relative {
                return HarmonicRelation::Relative;
            }
            if a == b {
                return HarmonicRelation::Parallel;
            }
        }
        HarmonicRelation::Other
    }
}

fn parse_camelot_number(num: u8, mode: Mode) -> Option<CanonicalKey> {
    if !(1..=12).contains(&num) {
        return None;
    }
    // 1B = B(11), +7 semitons por passo na roda; 1A = Abm(8)
    let base = match mode {
        Mode::Major => 11u8,
        Mode::Minor => 8u8,
    };
    let tonic = (base + (num - 1) * 7) % 12;
    Some(CanonicalKey { tonic, mode })
}

/// Parser tolerante para `djmdKey.ScaleName` (Classic, Camelot, Open Key e variantes).
pub fn parse_scale_name(raw: &str) -> Option<(CanonicalKey, KeyStyle)> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let bytes = s.as_bytes();

    // 1) Camelot (`1A`..`12B`, com ou sem zero a esquerda) e Open Key (`1m`..`12d`)
    if bytes[0].is_ascii_digit() {
        let (&last, head) = bytes.split_last()?;
        if !last.is_ascii() {
            return None;
        }
        let num_str = std::str::from_utf8(head).ok()?;
        if !num_str.is_empty() && num_str.bytes().all(|b| b.is_ascii_digit()) {
            let num: u8 = num_str.parse().ok()?;
            if !(1..=12).contains(&num) {
                return None;
            }
            return match last.to_ascii_lowercase() {
                b'a' => Some((parse_camelot_number(num, Mode::Minor)?, KeyStyle::Camelot)),
                b'b' => Some((parse_camelot_number(num, Mode::Major)?, KeyStyle::Camelot)),
                b'm' => {
                    let cam_num = ((num + 6) % 12) + 1;
                    Some((parse_camelot_number(cam_num, Mode::Minor)?, KeyStyle::OpenKey))
                }
                b'd' => {
                    let cam_num = ((num + 6) % 12) + 1;
                    Some((parse_camelot_number(cam_num, Mode::Major)?, KeyStyle::OpenKey))
                }
                _ => None,
            };
        }
        return None;
    }

    // 2) Classic (`C`, `Am`, `F#m`, `Db`, `Amaj`, `Fmin`, `G# minor`, `Bb major`, etc.)
    let base_tonic: u8 = match bytes[0].to_ascii_uppercase() {
        b'C' => 0,
        b'D' => 2,
        b'E' => 4,
        b'F' => 5,
        b'G' => 7,
        b'A' => 9,
        b'B' => 11,
        _ => return None,
    };
    let mut rest = s.get(1..)?;
    let tonic = if let Some(r) = rest.strip_prefix('#') {
        rest = r;
        (base_tonic + 1) % 12
    } else if let Some(r) = rest.strip_prefix('b') {
        rest = r;
        (base_tonic + 11) % 12
    } else {
        base_tonic
    };

    let mode = match rest.trim().to_ascii_lowercase().as_str() {
        "" | "maj" | "major" => Mode::Major,
        "m" | "min" | "minor" => Mode::Minor,
        _ => return None,
    };
    Some((CanonicalKey { tonic, mode }, KeyStyle::Classic))
}

/// Ordem oficial das 24 classes do `models/skey.onnx`
/// (deezer/skey/skey/key_detection.py @ 918b83d2 e musetric/skey-onnx/config.json):
/// 0..11 = A Major..G# Major, 12..23 = B minor..Bb minor.
pub fn from_skey_index(index: usize) -> Option<CanonicalKey> {
    let &(tonic, mode) = SKEY_ORDER.get(index)?;
    Some(CanonicalKey { tonic, mode })
}

/// Desfaz o 2.o softmax do grafo `skey.onnx` sem alterar o argmax.
pub fn recover_first_softmax(probs_double: &[f32; 24]) -> [f32; 24] {
    let mut lp = [0.0_f64; 24];
    let mut lp_sum = 0.0_f64;
    for i in 0..24 {
        let v = (probs_double[i] as f64).clamp(1e-12, 1.0).ln();
        lp[i] = v;
        lp_sum += v;
    }
    let shift = (1.0 - lp_sum) / 24.0;
    let mut out = [0.0_f32; 24];
    let mut total = 0.0_f64;
    for i in 0..24 {
        let p = (lp[i] + shift).clamp(0.0, 1.0);
        out[i] = p as f32;
        total += p;
    }
    if total > 0.0 {
        for v in &mut out {
            *v = ((*v as f64) / total) as f32;
        }
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DjmdKeyEntry {
    pub id: String,
    pub scale_name: String,
    pub canonical: Option<CanonicalKey>,
    pub style: Option<KeyStyle>,
}

/// Mapa dinamico construido a partir das entradas reais de `djmdKey`.
/// Prefere a entrada Camelot como ID de destino (validado nos Gates G3 e G6).
#[derive(Debug, Clone, Default)]
pub struct DjmdKeyMap {
    by_id: HashMap<String, DjmdKeyEntry>,
    target_by_canonical: HashMap<CanonicalKey, String>,
}

impl DjmdKeyMap {
    pub fn from_rows(rows: impl IntoIterator<Item = (String, String)>) -> Self {
        let mut by_id = HashMap::new();
        let mut candidates: HashMap<CanonicalKey, (u8, String)> = HashMap::new();

        for (id, scale_name) in rows {
            let parsed = parse_scale_name(&scale_name);
            let (canonical, style) = match parsed {
                Some((c, st)) => (Some(c), Some(st)),
                None => (None, None),
            };
            if let (Some(c), Some(st)) = (canonical, style) {
                // Prioridade: Camelot (0) > Classic curto (1) > outros aliases (2)
                let rank = match st {
                    KeyStyle::Camelot => 0,
                    KeyStyle::Classic if scale_name.trim() == c.to_classic() => 1,
                    _ => 2,
                };
                match candidates.get(&c) {
                    Some((best_rank, best_id)) if *best_rank < rank || (*best_rank == rank && best_id <= &id) => {}
                    _ => {
                        candidates.insert(c, (rank, id.clone()));
                    }
                }
            }
            by_id.insert(
                id.clone(),
                DjmdKeyEntry {
                    id,
                    scale_name,
                    canonical,
                    style,
                },
            );
        }

        let target_by_canonical = candidates.into_iter().map(|(k, (_, id))| (k, id)).collect();
        Self {
            by_id,
            target_by_canonical,
        }
    }

    pub fn resolve_id(&self, key_id: &str) -> Option<&DjmdKeyEntry> {
        self.by_id.get(key_id)
    }

    pub fn canonical_for_id(&self, key_id: &str) -> Option<CanonicalKey> {
        self.by_id.get(key_id).and_then(|e| e.canonical)
    }

    pub fn target_id_for(&self, key: CanonicalKey) -> Option<&str> {
        self.target_by_canonical.get(&key).map(String::as_str)
    }

    pub fn len(&self) -> usize {
        self.by_id.len()
    }

    pub fn is_empty(&self) -> bool {
        self.by_id.is_empty()
    }
}

#[derive(Debug, Clone, Copy)]
pub struct PreselectInput {
    pub service_id: i32,
    pub has_error: bool,
    pub current: Option<CanonicalKey>,
    pub predicted: CanonicalKey,
    pub confidence: f32,
    pub threshold: f32,
    pub has_target_key_id: bool,
    pub allow_empty_current: bool,
}

/// Regras de pre-selecao automatica (docs/04-arquitetura-backend.md §4.5).
pub fn should_preselect(input: &PreselectInput) -> bool {
    if input.service_id != 0 || input.has_error || !input.has_target_key_id {
        return false;
    }
    if !input.confidence.is_finite()
        || !input.threshold.is_finite()
        || input.confidence < input.threshold
    {
        return false;
    }
    match input.current {
        Some(cur) => cur != input.predicted,
        None => input.allow_empty_current,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_conversions_cover_all_24_keys_uniquely() {
        let mut cam = std::collections::HashSet::new();
        let mut cls = std::collections::HashSet::new();
        let mut opk = std::collections::HashSet::new();

        for tonic in 0..12u8 {
            for mode in [Mode::Major, Mode::Minor] {
                let k = CanonicalKey::new(tonic, mode).expect("valid key");
                assert!(cam.insert(k.to_camelot()), "duplicate camelot for {k:?}");
                assert!(cls.insert(k.to_classic()), "duplicate classic for {k:?}");
                assert!(opk.insert(k.to_open_key()), "duplicate openkey for {k:?}");

                // Roundtrip em todas as 3 notacoes
                assert_eq!(parse_scale_name(k.to_camelot()), Some((k, KeyStyle::Camelot)));
                assert_eq!(parse_scale_name(k.to_classic()), Some((k, KeyStyle::Classic)));
                assert_eq!(parse_scale_name(k.to_open_key()), Some((k, KeyStyle::OpenKey)));
            }
        }
        assert_eq!(cam.len(), 24);
        assert!(CanonicalKey::new(12, Mode::Major).is_none());
    }

    #[test]
    fn spot_check_known_equivalences() {
        let a_min = CanonicalKey::new(9, Mode::Minor).unwrap();
        assert_eq!(a_min.to_camelot(), "8A");
        assert_eq!(a_min.to_classic(), "Am");
        assert_eq!(a_min.to_open_key(), "1m");

        let c_maj = CanonicalKey::new(0, Mode::Major).unwrap();
        assert_eq!(c_maj.to_camelot(), "8B");
        assert_eq!(c_maj.to_classic(), "C");
        assert_eq!(c_maj.to_open_key(), "1d");

        let ab_min = CanonicalKey::new(8, Mode::Minor).unwrap();
        assert_eq!(ab_min.to_camelot(), "1A");
        assert_eq!(ab_min.to_classic(), "Abm");
        assert_eq!(ab_min.to_open_key(), "6m");

        let fs_min = CanonicalKey::new(6, Mode::Minor).unwrap();
        assert_eq!(fs_min.to_camelot(), "11A");
        assert_eq!(fs_min.to_classic(), "F#m");
        assert_eq!(fs_min.to_open_key(), "4m");
    }

    #[test]
    fn parses_all_50_real_rekordbox_7_2_18_djmd_key_entries() {
        // Todas as 50 entradas reais documentadas em docs/etapa0/schema-7.2.18.md
        let real_50 = [
            ("42239630", "F", "7B"),
            ("171944719", "Amaj", "11B"),
            ("254495128", "11B", "11B"),
            ("304554467", "D", "10B"),
            ("319118644", "3B", "3B"),
            ("412359650", "Fm", "4A"),
            ("520606343", "8A", "8A"),
            ("558401883", "Gm", "6A"),
            ("723410230", "Db", "3B"),
            ("788105137", "3A", "3A"),
            ("925510472", "E", "12B"),
            ("1267202440", "B", "1B"),
            ("1312060005", "Dbm", "12A"),
            ("1430574201", "Abm", "1A"),
            ("1483831154", "Ebm", "2A"),
            ("1490710606", "Bbm", "3A"),
            ("1529752283", "Bm", "10A"),
            ("1549541020", "12B", "12B"),
            ("1941447764", "8B", "8B"),
            ("2025300388", "9A", "9A"),
            ("2035124277", "9B", "9B"),
            ("2100203028", "4B", "4B"),
            ("2170532229", "7B", "7B"),
            ("2202894201", "12A", "12A"),
            ("2221791696", "Cm", "5A"),
            ("2403393700", "2B", "2B"),
            ("2590249403", "4A", "4A"),
            ("2620002490", "C", "8B"),
            ("2642540552", "11A", "11A"),
            ("2667768215", "5A", "5A"),
            ("2676704675", "Fmin", "4A"),
            ("2683032607", "10A", "10A"),
            ("2693826130", "1B", "1B"),
            ("2728810719", "Bb", "6B"),
            ("2768676593", "1A", "1A"),
            ("2857057420", "6B", "6B"),
            ("3027641225", "Am", "8A"),
            ("3190748801", "F#", "2B"),
            ("3231339394", "G", "9B"),
            ("3411060729", "Dm", "7A"),
            ("3465333099", "Eb", "5B"),
            ("3621021303", "7A", "7A"),
            ("3853771645", "5B", "5B"),
            ("3905811464", "10B", "10B"),
            ("3914667454", "Em", "9A"),
            ("4005515099", "F#m", "11A"),
            ("4011964241", "Ab", "4B"),
            ("4150548983", "6A", "6A"),
            ("4211915656", "A", "11B"),
            ("4233601627", "2A", "2A"),
        ];
        assert_eq!(real_50.len(), 50);

        for (id, scale_name, expected_camelot) in real_50 {
            let (parsed, _) = parse_scale_name(scale_name)
                .unwrap_or_else(|| panic!("failed to parse djmdKey {id}: {scale_name}"));
            assert_eq!(parsed.to_camelot(), expected_camelot, "mismatch on {scale_name}");
        }

        // Entradas invalidas devolvem None
        for bad in ["", "   ", "0", "13A", "0A", "H#m", "Unknown"] {
            assert!(parse_scale_name(bad).is_none(), "should reject {bad:?}");
        }

        // Mapa dinamico prefere o ID Camelot como destino (validado no Gate G3/G6)
        let map = DjmdKeyMap::from_rows(
            real_50.iter().map(|(id, name, _)| (id.to_string(), name.to_string())),
        );
        assert_eq!(map.len(), 50);
        let a_min = CanonicalKey::new(9, Mode::Minor).unwrap();
        assert_eq!(map.target_id_for(a_min), Some("520606343")); // 8A, nao Am (3027641225)
        assert_eq!(map.canonical_for_id("3027641225"), Some(a_min)); // Am resolve para o mesmo canonico
        assert_eq!(map.canonical_for_id("520606343"), Some(a_min));
        assert_eq!(map.canonical_for_id("0"), None);
    }

    #[test]
    fn skey_24_class_order_matches_official_deezer_map() {
        let expected_camelot = [
            "11B", "6B", "1B", "8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", // 0..11 Major
            "10A", "5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", // 12..23 minor
        ];
        for (idx, exp) in expected_camelot.iter().enumerate() {
            let k = from_skey_index(idx).expect("valid index");
            assert_eq!(k.to_camelot(), *exp, "index {idx}");
        }
        assert!(from_skey_index(24).is_none());
    }

    #[test]
    fn recover_first_softmax_inverts_second_softmax() {
        let mut p_orig = [0.01_f32; 24];
        p_orig[22] = 0.77; // A minor (8A)
        let s: f32 = p_orig.iter().sum();
        for v in &mut p_orig {
            *v /= s;
        }
        // Aplicar 2.o softmax como o skey.onnx faz
        let exps: Vec<f32> = p_orig.iter().map(|v| v.exp()).collect();
        let z: f32 = exps.iter().sum();
        let mut p_double = [0.0_f32; 24];
        for i in 0..24 {
            p_double[i] = exps[i] / z;
        }
        let recovered = recover_first_softmax(&p_double);
        let sum: f32 = recovered.iter().sum();
        assert!((sum - 1.0).abs() < 1e-4);
        assert!((recovered[22] - p_orig[22]).abs() < 1e-4);
    }

    #[test]
    fn harmonic_relations_match_mirex_rules() {
        let am = CanonicalKey::new(9, Mode::Minor).unwrap(); // 8A
        let em = CanonicalKey::new(4, Mode::Minor).unwrap(); // 9A (+5th)
        let dm = CanonicalKey::new(2, Mode::Minor).unwrap(); // 7A (-5th)
        let c = CanonicalKey::new(0, Mode::Major).unwrap(); // 8B (relative)
        let a = CanonicalKey::new(9, Mode::Major).unwrap(); // 11B (parallel)
        let fm = CanonicalKey::new(5, Mode::Minor).unwrap(); // 4A (other)

        assert_eq!(am.relation_to(am), HarmonicRelation::Exact);
        assert_eq!(em.relation_to(am), HarmonicRelation::Fifth);
        assert_eq!(dm.relation_to(am), HarmonicRelation::Fifth);
        assert_eq!(c.relation_to(am), HarmonicRelation::Relative);
        assert_eq!(am.relation_to(c), HarmonicRelation::Relative);
        assert_eq!(a.relation_to(am), HarmonicRelation::Parallel);
        assert_eq!(fm.relation_to(am), HarmonicRelation::Other);
    }

    #[test]
    fn preselect_rules_enforce_all_guards() {
        let am = CanonicalKey::new(9, Mode::Minor).unwrap();
        let em = CanonicalKey::new(4, Mode::Minor).unwrap();
        let base = PreselectInput {
            service_id: 0,
            has_error: false,
            current: Some(am),
            predicted: em,
            confidence: 0.80,
            threshold: 0.70,
            has_target_key_id: true,
            allow_empty_current: false,
        };
        assert!(should_preselect(&base));
        // Mesma key canonica -> nao pre-seleciona
        assert!(!should_preselect(&PreselectInput { predicted: am, ..base }));
        // Confianca abaixo do limiar -> nao pre-seleciona
        assert!(!should_preselect(&PreselectInput { confidence: 0.69, ..base }));
        // Streaming (ServiceID != 0) -> bloqueado
        assert!(!should_preselect(&PreselectInput { service_id: 1, ..base }));
        // Erro de analise -> bloqueado
        assert!(!should_preselect(&PreselectInput { has_error: true, ..base }));
        // Sem KeyID de destino -> bloqueado
        assert!(!should_preselect(&PreselectInput { has_target_key_id: false, ..base }));
        // Faixa sem key atual: desmarcada por omissao, selecionavel se opt-in
        assert!(!should_preselect(&PreselectInput { current: None, ..base }));
        assert!(should_preselect(&PreselectInput { current: None, allow_empty_current: true, ..base }));
        // Valores nao finitos (NaN / Infinity) devem falhar fechado
        assert!(!should_preselect(&PreselectInput { confidence: f32::NAN, ..base }));
        assert!(!should_preselect(&PreselectInput { threshold: f32::NAN, ..base }));
        assert!(!should_preselect(&PreselectInput { confidence: f32::INFINITY, ..base }));
        assert!(!should_preselect(&PreselectInput { threshold: f32::INFINITY, ..base }));
        assert!(!should_preselect(&PreselectInput { confidence: f32::NEG_INFINITY, ..base }));
    }

    #[test]
    fn deserializing_out_of_range_canonical_key_fails_without_panic() {
        let valid: CanonicalKey = serde_json::from_str(r#"{"tonic":9,"mode":"Minor"}"#).unwrap();
        assert_eq!(valid.tonic(), 9);
        assert_eq!(valid.to_camelot(), "8A");

        for raw in [
            r#"{"tonic":12,"mode":"Major"}"#,
            r#"{"tonic":255,"mode":"Minor"}"#,
            r#"{"tonic":13,"mode":"Minor"}"#,
        ] {
            let err = serde_json::from_str::<CanonicalKey>(raw).unwrap_err();
            assert!(
                err.to_string().contains("fora dos limites"),
                "erro inesperado para {raw}: {err}"
            );
        }
    }

    #[test]
    fn parse_scale_name_handles_multibyte_utf8_without_panic() {
        for raw in ["1♯", "8♭", "12♯", "0♭", "1€", "C♯", "A♭"] {
            assert_eq!(parse_scale_name(raw), None, "esperava None para {raw:?}");
        }
    }
}
