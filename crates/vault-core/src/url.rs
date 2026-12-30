use crate::error::VaultError;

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
    if trimmed
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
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

pub(crate) fn plain_host(raw: &str) -> Option<String> {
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

#[cfg(test)]
mod tests {
    use super::{domains_match, host_from_url, normalize_open_url};
    use crate::error::VaultError;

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
    fn garis_miring_terbalik_ditolak_seperti_browser() {
        for input in [
            "https://evil.com\\@bank.com",
            "https://bank.com\\@evil.com",
            "https://contoh.id/masuk\\lanjut",
            "evil.com\\@bank.com",
        ] {
            assert_eq!(
                normalize_open_url(input),
                Err(err("URL tidak valid.")),
                "{input}"
            );
            assert_eq!(host_from_url(input), None, "{input}");
        }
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
}
