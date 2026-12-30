use crate::model::{Entry, EntryKind};
use crate::url::{domains_match, host_from_url, plain_host};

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
    use super::autofill_candidates;
    use crate::key::FakeRng;
    use crate::model::{Entry, EntryInput, EntryKind, Vault};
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
