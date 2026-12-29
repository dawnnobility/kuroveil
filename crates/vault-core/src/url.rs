use crate::error::VaultError;
use crate::model::{Entry, EntryKind};

const EMPTY_URL_ERROR: &str = "URL belum diisi.";
const INVALID_URL_ERROR: &str = "URL tidak valid.";
const SCHEME_ERROR: &str = "URL hanya boleh http atau https.";

fn invalid(message: &str) -> VaultError {
    VaultError::InvalidEntry(message.to_string())
}

struct ParsedUrl {
    normalized: String,
    host: String,
}

fn parse_port(raw: &str) -> Result<u16, &'static str> {
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(INVALID_URL_ERROR);
    }
    let value: u32 = raw.parse().map_err(|_| INVALID_URL_ERROR)?;
    if value == 0 || value > 65_535 {
        return Err(INVALID_URL_ERROR);
    }
    Ok(value as u16)
}

fn valid_hostname(host: &str) -> bool {
    !host.is_empty()
        && host
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '.' | '_' | '~'))
}

fn detect_scheme(input: &str) -> Option<(String, &str)> {
    let colon = input.find(':')?;
    let prefix = &input[..colon];
    let first = prefix.as_bytes().first().copied()?;
    if !first.is_ascii_alphabetic()
        || !prefix
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
    {
        return None;
    }
    Some((prefix.to_ascii_lowercase(), &input[colon + 1..]))
}

fn parse_url(input: &str) -> Result<ParsedUrl, &'static str> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(EMPTY_URL_ERROR);
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(INVALID_URL_ERROR);
    }

    let (scheme, after_slashes) = match detect_scheme(trimmed) {
        Some((scheme, after_colon)) => {
            if scheme != "http" && scheme != "https" {
                return Err(SCHEME_ERROR);
            }
            let Some(rest) = after_colon.strip_prefix("//") else {
                return Err(INVALID_URL_ERROR);
            };
            (scheme, rest)
        }
        None => ("https".to_string(), trimmed),
    };

    let authority_end = after_slashes
        .find(|c| c == '/' || c == '?' || c == '#')
        .unwrap_or(after_slashes.len());
    let authority = &after_slashes[..authority_end];
    let suffix = &after_slashes[authority_end..];
    if authority.is_empty() {
        return Err(INVALID_URL_ERROR);
    }

    let (userinfo, hostport) = match authority.rfind('@') {
        Some(index) => (&authority[..index], &authority[index + 1..]),
        None => ("", authority),
    };
    if hostport.is_empty() {
        return Err(INVALID_URL_ERROR);
    }

    let (host_for_url, host, port) = if let Some(rest) = hostport.strip_prefix('[') {
        let Some(close) = rest.find(']') else {
            return Err(INVALID_URL_ERROR);
        };
        let inner = &rest[..close];
        let after = &rest[close + 1..];
        if inner.is_empty()
            || !inner.contains(':')
            || !inner
                .chars()
                .all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.')
        {
            return Err(INVALID_URL_ERROR);
        }
        let lower = inner.to_ascii_lowercase();
        let port = if after.is_empty() {
            None
        } else if let Some(raw) = after.strip_prefix(':') {
            Some(parse_port(raw)?)
        } else {
            return Err(INVALID_URL_ERROR);
        };
        (format!("[{lower}]"), lower, port)
    } else {
        let (raw_host, port) = match hostport.matches(':').count() {
            0 => (hostport, None),
            1 => {
                let index = hostport.find(':').expect("satu titik dua");
                (
                    &hostport[..index],
                    Some(parse_port(&hostport[index + 1..])?),
                )
            }
            _ => return Err(INVALID_URL_ERROR),
        };
        let host = raw_host.to_lowercase().trim_end_matches('.').to_string();
        if !valid_hostname(&host) {
            return Err(INVALID_URL_ERROR);
        }
        (host.clone(), host, port)
    };

    let mut normalized = String::with_capacity(trimmed.len() + 8);
    normalized.push_str(&scheme);
    normalized.push_str("://");
    if !userinfo.is_empty() {
        normalized.push_str(userinfo);
        normalized.push('@');
    }
    normalized.push_str(&host_for_url);
    if let Some(port) = port {
        normalized.push(':');
        normalized.push_str(&port.to_string());
    }
    normalized.push_str(suffix);

    Ok(ParsedUrl { normalized, host })
}

pub fn normalize_open_url(input: &str) -> Result<String, VaultError> {
    parse_url(input)
        .map(|parsed| parsed.normalized)
        .map_err(invalid)
}

pub fn host_from_url(input: &str) -> Option<String> {
    parse_url(input).ok().map(|parsed| parsed.host)
}

fn plain_host(raw: &str) -> Option<String> {
    let host = raw.trim().to_lowercase();
    let host = host.trim_end_matches('.').to_string();
    if host.is_empty() {
        return None;
    }
    Some(host)
}

pub fn domains_match(a: &str, b: &str) -> bool {
    let (Some(a), Some(b)) = (plain_host(a), plain_host(b)) else {
        return false;
    };
    if a == b {
        return true;
    }
    a.ends_with(&format!(".{b}")) || b.ends_with(&format!(".{a}"))
}

pub fn autofill_candidates<'a>(entries: &'a [Entry], web_domain: &str) -> (Vec<&'a Entry>, bool) {
    let mut logins: Vec<&Entry> = entries
        .iter()
        .filter(|entry| entry.kind == EntryKind::Login)
        .collect();
    logins.sort_by_cached_key(|entry| {
        (
            !entry.favorite,
            entry.title.to_lowercase(),
            entry.id.clone(),
        )
    });

    let domain = plain_host(web_domain).filter(|value| !value.is_empty());
    let Some(domain) = domain else {
        return (logins, false);
    };

    let matched: Vec<&Entry> = logins
        .iter()
        .copied()
        .filter(|entry| {
            host_from_url(&entry.url)
                .map(|host| domains_match(&host, &domain))
                .unwrap_or(false)
        })
        .collect();
    if matched.is_empty() {
        (logins, true)
    } else {
        (matched, false)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        autofill_candidates, domains_match, host_from_url, normalize_open_url,
    };
    use crate::error::VaultError;
    use crate::key::FakeRng;
    use crate::model::{Entry, EntryInput, EntryKind, Vault};

    fn err(message: &str) -> VaultError {
        VaultError::InvalidEntry(message.to_string())
    }

    #[test]
    fn url_kosong_dan_spasi_saja_ditolak() {
        for input in ["", "   ", "\t\n "] {
            assert_eq!(normalize_open_url(input), Err(err("URL belum diisi.")));
        }
    }

    #[test]
    fn tanpa_skema_ditambah_https_dan_host_dinormalkan() {
        assert_eq!(
            normalize_open_url("contoh.id/path").unwrap(),
            "https://contoh.id/path"
        );
        assert_eq!(
            normalize_open_url("  contoh.id  ").unwrap(),
            "https://contoh.id"
        );
        assert_eq!(
            normalize_open_url("Contoh.ID./x?y=1#z").unwrap(),
            "https://contoh.id/x?y=1#z"
        );
        assert_eq!(
            normalize_open_url("HTTP://Contoh.ID:8080/a?b=1").unwrap(),
            "http://contoh.id:8080/a?b=1"
        );
        assert_eq!(
            normalize_open_url("https://user:pass@Contoh.ID:443/p").unwrap(),
            "https://user:pass@contoh.id:443/p"
        );
    }

    #[test]
    fn skema_selain_http_ditolak_dengan_pesan_khusus() {
        for input in [
            "javascript:alert(1)",
            "ftp://contoh.id",
            "data:text/html,halo",
            "mailto:halo@contoh.id",
            "file:///etc/passwd",
            "intent://x",
        ] {
            assert_eq!(normalize_open_url(input), Err(err("URL hanya boleh http atau https.")));
        }
    }

    #[test]
    fn url_rusak_tanpa_host_atau_karakter_terlarang() {
        for input in [
            "https://",
            "https:///path",
            "https://con toh.id",
            "https://contoh.id/a b",
            "https://contoh.id/\u{0007}",
            "http:contoh.id",
            "https://contoh.id:0",
            "https://contoh.id:65536",
            "https://contoh.id:abc",
            "https://contoh.id:",
            "https://[2001:db8::1",
            "https://[]",
            "https://[bukan:ipv6]",
            "https://[2001:db8::1]x",
            "https://[2001:db8::1]:70000",
            "https://user@",
        ] {
            assert_eq!(normalize_open_url(input), Err(err("URL tidak valid.")), "{input}");
        }
        assert_eq!(
            normalize_open_url("https://contoh.id./").unwrap(),
            "https://contoh.id/"
        );
    }

    #[test]
    fn ipv6_userinfo_dan_port_terbaca() {
        assert_eq!(
            normalize_open_url("https://[2001:DB8::1]:8443/x").unwrap(),
            "https://[2001:db8::1]:8443/x"
        );
        assert_eq!(
            normalize_open_url("https://[::1]").unwrap(),
            "https://[::1]"
        );
        assert_eq!(host_from_url("https://user:pass@Contoh.ID:8080/x").as_deref(), Some("contoh.id"));
        assert_eq!(host_from_url("contoh.id/path").as_deref(), Some("contoh.id"));
        assert_eq!(host_from_url("https://contoh.id.:443/x").as_deref(), Some("contoh.id"));
        assert_eq!(host_from_url("https://[2001:DB8::1]:8443/x").as_deref(), Some("2001:db8::1"));
        assert_eq!(host_from_url(""), None);
        assert_eq!(host_from_url("javascript:alert(1)"), None);
        assert_eq!(host_from_url("https://"), None);
    }

    #[test]
    fn domains_match_dua_arah_berbatas_titik() {
        assert!(domains_match("example.com", "example.com"));
        assert!(domains_match("EXAMPLE.COM.", "example.com"));
        assert!(domains_match("example.com", "login.example.com"));
        assert!(domains_match("login.example.com", "example.com"));
        assert!(domains_match("a.b.example.com", "example.com"));
        assert!(!domains_match("notexample.com", "example.com"));
        assert!(!domains_match("example.com", "notexample.com"));
        assert!(!domains_match("example.com.evil.id", "example.com"));
        assert!(!domains_match("", ""));
        assert!(!domains_match("", "example.com"));
        assert!(!domains_match("   ", "example.com"));
        assert!(!domains_match(".", "example.com"));
    }

    fn entry(
        id: &str,
        title: &str,
        kind: EntryKind,
        url: &str,
        favorite: bool,
    ) -> Entry {
        let mut input = EntryInput {
            id: None,
            kind,
            title: title.to_string(),
            username: "u".to_string(),
            password: "rahasia123456".to_string(),
            notes: String::new(),
            url: url.to_string(),
            favorite,
            totp: Default::default(),
            tags: Vec::new(),
            card: None,
        };
        if kind == EntryKind::Card {
            input.username.clear();
            input.password.clear();
            input.url.clear();
            input.card = Some(crate::model::CardFields {
                holder: "Budi".to_string(),
                number: "4111111111111111".to_string(),
                expiry: "01/30".to_string(),
                security_code: "123".to_string(),
            });
        }
        if kind == EntryKind::Note {
            input.username.clear();
            input.password.clear();
            input.url.clear();
            input.notes = "catatan".to_string();
        }
        let mut vault = Vault::empty();
        vault
            .upsert(input, 0, &mut FakeRng::new(vec![7u8; 16]))
            .unwrap();
        let mut entry = vault.entries.remove(0);
        entry.id = id.to_string();
        entry.created_at = None;
        entry.updated_at = None;
        entry.password_changed_at = None;
        entry.favorite = favorite;
        entry
    }

    fn ids<'a>(entries: &'a [&'a Entry]) -> Vec<&'a str> {
        entries.iter().map(|entry| entry.id.as_str()).collect()
    }

    #[test]
    fn kandidat_hanya_login_dan_terurut_favorit_lalu_judul() {
        let entries = vec![
            entry("k", "Kartu", EntryKind::Card, "", true),
            entry("n", "Catatan", EntryKind::Note, "", true),
            entry("b", "beta", EntryKind::Login, "https://beta.contoh.id", false),
            entry("a", "Alpha", EntryKind::Login, "https://alpha.contoh.id", false),
            entry("f", "zeta", EntryKind::Login, "", true),
            entry("u", "Tanpa URL", EntryKind::Login, "bukan url", false),
        ];
        let (all, mismatch) = autofill_candidates(&entries, "");
        assert!(!mismatch);
        assert_eq!(ids(&all), ["f", "a", "b", "u"]);

        let (spaces, mismatch) = autofill_candidates(&entries, "   ");
        assert!(!mismatch);
        assert_eq!(ids(&spaces), ["f", "a", "b", "u"]);
    }

    #[test]
    fn kandidat_menyaring_domain_cocok_atau_fallback_dengan_mismatch() {
        let entries = vec![
            entry("a", "Alpha", EntryKind::Login, "https://login.example.com/masuk", false),
            entry("b", "Beta", EntryKind::Login, "https://notexample.com", false),
            entry("c", "Gamma", EntryKind::Login, "https://bank.contoh.id", true),
            entry("d", "Delta", EntryKind::Login, "", false),
            entry("k", "Kartu", EntryKind::Card, "", true),
        ];

        let (matched, mismatch) = autofill_candidates(&entries, "EXAMPLE.com");
        assert!(!mismatch);
        assert_eq!(ids(&matched), ["a"]);

        let (sub, mismatch) = autofill_candidates(&entries, "login.example.com");
        assert!(!mismatch);
        assert_eq!(ids(&sub), ["a"]);

        let (fallback, mismatch) = autofill_candidates(&entries, "tidakcocok.id");
        assert!(mismatch);
        assert_eq!(ids(&fallback), ["c", "a", "b", "d"]);

        let (bad_domain, mismatch) = autofill_candidates(&entries, "example.com.");
        assert!(!mismatch);
        assert_eq!(ids(&bad_domain), ["a"]);
    }
}
