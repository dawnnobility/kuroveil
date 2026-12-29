use crate::constants::OTPAUTH_MAX_CHARS;
use crate::error::VaultError;
use crate::model::TotpInput;
use crate::totp::normalize_config;

const INVALID_LINK: &str = "Tautan otpauth:// tidak valid.";
const ONLY_TOTP: &str = "Hanya tautan otpauth://totp yang didukung.";

fn invalid(message: &str) -> VaultError {
    VaultError::InvalidEntry(message.to_string())
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let high = hex_value(*bytes.get(index + 1)?)?;
            let low = hex_value(*bytes.get(index + 2)?)?;
            decoded.push(high * 16 + low);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).ok()
}

fn parse_number(raw: &str) -> Option<u32> {
    if raw.is_empty() || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    raw.parse::<u32>().ok()
}

/// Mengurai tautan `otpauth://totp/...` menjadi konfigurasi 2FA yang sudah dirapikan.
pub fn parse_otpauth(uri: &str) -> Result<TotpInput, VaultError> {
    if uri.chars().count() > OTPAUTH_MAX_CHARS {
        return Err(invalid(INVALID_LINK));
    }

    let (scheme, rest) = uri
        .split_once("://")
        .ok_or_else(|| invalid(INVALID_LINK))?;
    if !scheme.eq_ignore_ascii_case("otpauth") {
        return Err(invalid(INVALID_LINK));
    }

    let host_end = rest
        .find(|character| matches!(character, '/' | '?' | '#'))
        .unwrap_or(rest.len());
    let host = &rest[..host_end];
    if host.is_empty() {
        return Err(invalid(INVALID_LINK));
    }
    if !host.eq_ignore_ascii_case("totp") {
        return Err(invalid(ONLY_TOTP));
    }

    let after_host = &rest[host_end..];
    let before_fragment = after_host
        .split_once('#')
        .map_or(after_host, |(head, _)| head);
    let (label, query) = before_fragment
        .split_once('?')
        .ok_or_else(|| invalid(INVALID_LINK))?;
    percent_decode(label).ok_or_else(|| invalid(INVALID_LINK))?;

    let mut secret: Option<String> = None;
    let mut algorithm: Option<String> = None;
    let mut digits: Option<u32> = None;
    let mut period: Option<u32> = None;
    let mut has_issuer = false;

    for pair in query.split('&') {
        let (raw_key, raw_value) = pair
            .split_once('=')
            .ok_or_else(|| invalid(INVALID_LINK))?;
        let key = percent_decode(raw_key).ok_or_else(|| invalid(INVALID_LINK))?;
        let value = percent_decode(raw_value).ok_or_else(|| invalid(INVALID_LINK))?;
        match key.to_ascii_lowercase().as_str() {
            "secret" => {
                if secret.is_some() {
                    return Err(invalid(INVALID_LINK));
                }
                secret = Some(value);
            }
            "issuer" => {
                if has_issuer {
                    return Err(invalid(INVALID_LINK));
                }
                has_issuer = true;
            }
            "algorithm" => {
                if algorithm.is_some() {
                    return Err(invalid(INVALID_LINK));
                }
                algorithm = Some(value);
            }
            "digits" => {
                if digits.is_some() {
                    return Err(invalid(INVALID_LINK));
                }
                digits = Some(parse_number(&value).ok_or_else(|| invalid(INVALID_LINK))?);
            }
            "period" => {
                if period.is_some() {
                    return Err(invalid(INVALID_LINK));
                }
                period = Some(parse_number(&value).ok_or_else(|| invalid(INVALID_LINK))?);
            }
            _ => {}
        }
    }

    let secret = secret
        .filter(|value| !value.is_empty())
        .ok_or_else(|| invalid(INVALID_LINK))?;
    let input = TotpInput {
        secret,
        algorithm: algorithm.unwrap_or_else(|| "SHA1".to_string()),
        digits: digits.unwrap_or(6),
        period: period.unwrap_or(30),
    };
    let config = normalize_config(&input)?;
    Ok(TotpInput {
        secret: config.secret.clone(),
        algorithm: config.algorithm.clone(),
        digits: config.digits,
        period: config.period,
    })
}

#[cfg(test)]
mod tests {
    use super::parse_otpauth;
    use crate::constants::OTPAUTH_MAX_CHARS;
    use crate::error::VaultError;
    use crate::model::TotpInput;

    const SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    const INVALID_LINK: &str = "Tautan otpauth:// tidak valid.";
    const ONLY_TOTP: &str = "Hanya tautan otpauth://totp yang didukung.";
    const SECRET_ERROR: &str =
        "Rahasia 2FA harus Base32 yang valid sepanjang 10–80 byte setelah didekode.";
    const ALGORITHM_ERROR: &str = "Algoritma 2FA harus SHA1, SHA256, atau SHA512.";
    const DIGITS_ERROR: &str = "Jumlah digit 2FA harus 6 atau 8.";
    const PERIOD_ERROR: &str = "Periode 2FA harus 30 detik.";

    fn input(secret: &str, algorithm: &str, digits: u32, period: u32) -> TotpInput {
        TotpInput {
            secret: secret.to_string(),
            algorithm: algorithm.to_string(),
            digits,
            period,
        }
    }

    fn assert_invalid(uri: &str, message: &str) {
        assert_eq!(
            parse_otpauth(uri),
            Err(VaultError::InvalidEntry(message.to_string())),
            "uri {uri:?} seharusnya ditolak"
        );
    }

    #[test]
    fn tautan_lengkap_dengan_label_issuer_dan_parameter_asing() {
        let result = parse_otpauth(
            "otpauth://totp/ACME%20Co:john.doe@email.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ACME%20Co&algorithm=SHA256&digits=8&period=30&foo=bar",
        )
        .unwrap();
        assert_eq!(result, input(SECRET, "SHA256", 8, 30));

        let lain = parse_otpauth(
            "otpauth://totp/Lain%3Aorang?issuer=Lain&foo=1&foo=2&algorithm=SHA256&digits=8&secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
        )
        .unwrap();
        assert_eq!(lain, result);
    }

    #[test]
    fn parameter_opsional_memakai_bawaan_dan_skema_host_parameter_tidak_peka_huruf() {
        let bawaan =
            parse_otpauth("otpauth://totp/label?secret=gezdgnbvgy3tqojqgezdgnbvgy3tqojq").unwrap();
        assert_eq!(bawaan, input(SECRET, "SHA1", 6, 30));

        let kapital = parse_otpauth(
            "OTPAUTH://TOTP/label?SECRET=gezdgnbvgy3tqojqgezdgnbvgy3tqojq&Algorithm=sha512&DIGITS=8&Period=30",
        )
        .unwrap();
        assert_eq!(kapital, input(SECRET, "SHA512", 8, 30));
    }

    #[test]
    fn persen_didekode_tanpa_mengubah_plus_menjadi_spasi() {
        let terdekode = parse_otpauth(
            "otpauth://totp/%E2%9C%93%20label?%73ecret=%47EZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&algorithm=%53HA%31&digits=%36&period=3%30&issuer=A%20B",
        )
        .unwrap();
        assert_eq!(terdekode, input(SECRET, "SHA1", 6, 30));

        for uri in [
            format!("otpauth://totp/label?secret={SECRET}+"),
            format!("otpauth://totp/label?secret={SECRET}%2B"),
        ] {
            assert_invalid(&uri, SECRET_ERROR);
        }
    }

    #[test]
    fn host_selain_totp_termasuk_hotp_ditolak() {
        for uri in [
            format!("otpauth://hotp/label?secret={SECRET}&counter=1"),
            format!("otpauth://HOTP/label?secret={SECRET}"),
            format!("otpauth://steam/label?secret={SECRET}"),
        ] {
            assert_invalid(&uri, ONLY_TOTP);
        }
    }

    #[test]
    fn uri_rusak_dan_query_tanpa_sama_dengan_ditolak() {
        for uri in [
            String::new(),
            "bukan tautan".to_string(),
            format!("https://totp/label?secret={SECRET}"),
            format!("otpauth:/totp/label?secret={SECRET}"),
            format!("otpauth:///label?secret={SECRET}"),
            format!("otpauth://totp/label?secret={SECRET}&rusak"),
            "otpauth://totp/label?secret".to_string(),
            "otpauth://totp?rusak".to_string(),
        ] {
            assert_invalid(&uri, INVALID_LINK);
        }
    }

    #[test]
    fn secret_hilang_atau_kosong_ditolak() {
        for uri in [
            "otpauth://totp/label",
            "otpauth://totp/label?",
            "otpauth://totp/label?issuer=Bank",
            "otpauth://totp/label?secret=",
            "otpauth://totp/label?secret=&issuer=Bank",
            "otpauth://totp",
        ] {
            assert_invalid(uri, INVALID_LINK);
        }
    }

    #[test]
    fn parameter_dikenal_ganda_ditolak() {
        let base = format!("otpauth://totp/label?secret={SECRET}");
        for uri in [
            format!("{base}&secret={SECRET}"),
            format!("{base}&SECRET={SECRET}"),
            format!("{base}&issuer=A&issuer=B"),
            format!("{base}&algorithm=SHA1&algorithm=SHA1"),
            format!("{base}&digits=6&digits=6"),
            format!("{base}&period=30&period=30"),
        ] {
            assert_invalid(&uri, INVALID_LINK);
        }

        let ok = parse_otpauth(&format!("{base}&foo=1&foo=2&foo=3")).unwrap();
        assert_eq!(ok, input(SECRET, "SHA1", 6, 30));
    }

    #[test]
    fn persen_tidak_valid_atau_utf8_salah_ditolak() {
        for uri in [
            "otpauth://totp/label?secret=GEZD%ZZ",
            "otpauth://totp/label?secret=GEZD%",
            "otpauth://totp/label?secret=GEZD%A",
            "otpauth://totp/label?secret=GEZD%FF",
            "otpauth://totp/label?secret=GEZD%C3%28",
            "otpauth://totp/%FF?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
            "otpauth://totp/label?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=%FF",
            "otpauth://totp/label?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&foo=%ZZ",
        ] {
            assert_invalid(uri, INVALID_LINK);
        }
    }

    #[test]
    fn digits_dan_period_bukan_angka_ditolak() {
        for bad in [
            "abc",
            "",
            "-6",
            "+6",
            "6.0",
            "6 ",
            " 6",
            "99999999999999999999",
        ] {
            assert_invalid(
                &format!("otpauth://totp/label?secret={SECRET}&digits={bad}"),
                INVALID_LINK,
            );
            assert_invalid(
                &format!("otpauth://totp/label?secret={SECRET}&period={bad}"),
                INVALID_LINK,
            );
        }
    }

    #[test]
    fn nilai_tidak_didukung_memakai_galat_normalize_config() {
        let base = format!("otpauth://totp/label?secret={SECRET}");
        assert_invalid(&format!("{base}&digits=7"), DIGITS_ERROR);
        assert_invalid(&format!("{base}&period=60"), PERIOD_ERROR);
        assert_invalid(&format!("{base}&algorithm=MD5"), ALGORITHM_ERROR);
        assert_invalid(&format!("{base}&algorithm="), ALGORITHM_ERROR);
        assert_invalid("otpauth://totp/label?secret=GEZDGNBV", SECRET_ERROR);
        assert_invalid("otpauth://totp/label?secret=bukan-base32!", SECRET_ERROR);
    }

    #[test]
    fn batas_panjang_dihitung_per_char() {
        let prefix = "otpauth://totp/";
        let suffix = format!("?secret={SECRET}");
        let tetap = prefix.chars().count() + suffix.chars().count();
        let label_ok = "é".repeat(OTPAUTH_MAX_CHARS - tetap);
        let ok_uri = format!("{prefix}{label_ok}{suffix}");
        assert_eq!(ok_uri.chars().count(), OTPAUTH_MAX_CHARS);
        assert_eq!(
            parse_otpauth(&ok_uri).unwrap(),
            input(SECRET, "SHA1", 6, 30)
        );

        let label_panjang = "é".repeat(OTPAUTH_MAX_CHARS - tetap + 1);
        let too_long = format!("{prefix}{label_panjang}{suffix}");
        assert_eq!(too_long.chars().count(), OTPAUTH_MAX_CHARS + 1);
        assert_invalid(&too_long, INVALID_LINK);
    }
}
