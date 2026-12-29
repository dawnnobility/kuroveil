use crate::model::EntryMeta;

pub fn search_meta(metas: &[EntryMeta], query: &str) -> Vec<EntryMeta> {
    let tokens: Vec<String> = query
        .split_whitespace()
        .map(|token| token.to_lowercase())
        .collect();
    if tokens.is_empty() {
        return metas.to_vec();
    }

    metas
        .iter()
        .filter(|meta| {
            let title = meta.title.to_lowercase();
            let username = meta.username.to_lowercase();
            let url = meta.url.to_lowercase();
            let tags: Vec<String> = meta.tags.iter().map(|tag| tag.to_lowercase()).collect();
            tokens.iter().all(|token| {
                title.contains(token.as_str())
                    || username.contains(token.as_str())
                    || url.contains(token.as_str())
                    || tags.iter().any(|tag| tag.contains(token.as_str()))
            })
        })
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::search_meta;
    use crate::key::FakeRng;
    use crate::model::{EntryInput, EntryMeta, TotpChange, Vault};

    fn meta(id: &str, title: &str, username: &str, has_notes: bool) -> EntryMeta {
        meta_url(id, title, username, "", has_notes, false)
    }

    fn meta_url(
        id: &str,
        title: &str,
        username: &str,
        url: &str,
        has_notes: bool,
        favorite: bool,
    ) -> EntryMeta {
        EntryMeta {
            id: id.to_string(),
            kind: Default::default(),
            title: title.to_string(),
            username: username.to_string(),
            has_notes,
            url: url.to_string(),
            favorite,
            has_totp: false,
            tags: Vec::new(),
            history_count: 0,
            created_at: None,
            updated_at: None,
        }
    }

    fn ids(metas: &[EntryMeta]) -> Vec<&str> {
        metas.iter().map(|m| m.id.as_str()).collect()
    }

    #[test]
    fn query_kosong_atau_spasi_saja_mengembalikan_semua_dengan_urutan_masukan() {
        let metas = vec![
            meta("c", "Kas", "sari", false),
            meta("a", "Bank BCA", "budi", true),
            meta("b", "Surel", "Budi@contoh.id", false),
        ];
        assert_eq!(search_meta(&metas, ""), metas);
        assert_eq!(search_meta(&metas, "   "), metas);
        assert_eq!(search_meta(&metas, " \t\n "), metas);
        assert_eq!(search_meta(&[], ""), Vec::<EntryMeta>::new());
    }

    #[test]
    fn query_mencocokkan_judul_atau_nama_pengguna_tanpa_peduli_huruf_besar() {
        let metas = vec![
            meta("c", "Kas", "sari", false),
            meta("a", "Bank BCA", "budi santoso", true),
            meta("b", "Surel", "Budi@contoh.id", false),
        ];
        assert_eq!(ids(&search_meta(&metas, "bank")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "BANK")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "budi")), ["a", "b"]);
        assert_eq!(ids(&search_meta(&metas, "contoh.id")), ["b"]);
        assert_eq!(ids(&search_meta(&metas, "sari")), ["c"]);
        assert_eq!(ids(&search_meta(&metas, "ca")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "rahasia")), Vec::<&str>::new());
    }

    #[test]
    fn semua_token_wajib_cocok_di_judul_atau_nama_pengguna() {
        let metas = vec![
            meta("a", "Bank BCA", "budi santoso", false),
            meta("b", "Bank BCA", "sari", false),
            meta("c", "Surel", "budi", false),
        ];
        assert_eq!(ids(&search_meta(&metas, "bca budi")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "budi bca")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "bank sari")), ["b"]);
        assert_eq!(ids(&search_meta(&metas, "bank bca")), ["a", "b"]);
        assert_eq!(ids(&search_meta(&metas, "bank\tsari")), ["b"]);
        assert_eq!(
            ids(&search_meta(&metas, "bank tidakada")),
            Vec::<&str>::new()
        );
        assert_eq!(
            ids(&search_meta(&metas, "budi tidakada")),
            Vec::<&str>::new()
        );
    }

    #[test]
    fn kata_sandi_dan_catatan_tidak_pernah_dicocokkan() {
        let mut vault = Vault::empty();
        let saved = vault
            .upsert(
                EntryInput {
                    id: None,
                    kind: Default::default(),
                    title: "Surel".to_string(),
                    username: "budi".to_string(),
                    password: "rahasia sekali".to_string(),
                    notes: "catatan rahasia".to_string(),
                    url: "https://surel.contoh.id/masuk".to_string(),
                    favorite: false,
                    totp: TotpChange::Keep,
                    tags: Vec::new(),
                    card: None,
                },
                0,
                &mut FakeRng::new(vec![1u8; 16]),
            )
            .unwrap();
        let metas = vault.sorted_meta();
        assert_eq!(ids(&search_meta(&metas, "rahasia")), Vec::<&str>::new());
        assert_eq!(ids(&search_meta(&metas, "catatan")), Vec::<&str>::new());
        assert_eq!(ids(&search_meta(&metas, "sekali")), Vec::<&str>::new());
        assert_eq!(ids(&search_meta(&metas, "surel")), [saved.id.as_str()]);
        assert_eq!(ids(&search_meta(&metas, "contoh.id")), [saved.id.as_str()]);
    }

    #[test]
    fn url_ikut_dicocokkan_tanpa_peduli_huruf_besar() {
        let metas = vec![
            meta_url(
                "a",
                "Bank BCA",
                "budi",
                "https://klikbca.example.id/masuk",
                false,
                true,
            ),
            meta_url("b", "Surel", "sari", "https://mail.contoh.id", false, false),
            meta("c", "Kas", "sari", false),
        ];
        assert_eq!(ids(&search_meta(&metas, "klikbca")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "KLIKBCA.EXAMPLE")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "contoh.id")), ["b"]);
        assert_eq!(ids(&search_meta(&metas, "bank klikbca")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "sari contoh")), ["b"]);
        assert_eq!(ids(&search_meta(&metas, "kas contoh")), Vec::<&str>::new());
    }

    #[test]
    fn emoji_aksen_dan_aksara_non_latin_cocok() {
        let metas = vec![
            meta("a", "🏦 Bank Émirats", "josé", false),
            meta("b", "Kunci 🔑", "Банк", true),
        ];
        assert_eq!(ids(&search_meta(&metas, "émirats")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "ÉMIRATS")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "🏦")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "josé")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "jose")), Vec::<&str>::new());
        assert_eq!(ids(&search_meta(&metas, "🔑")), ["b"]);
        assert_eq!(ids(&search_meta(&metas, "банк")), ["b"]);
        assert_eq!(ids(&search_meta(&metas, "БАНК")), ["b"]);
        assert_eq!(ids(&search_meta(&metas, "🏦 ém")), ["a"]);
    }

    fn meta_with_tags(id: &str, title: &str, username: &str, tags: &[&str]) -> EntryMeta {
        let mut meta = meta(id, title, username, false);
        meta.tags = tags.iter().map(|tag| tag.to_string()).collect();
        meta
    }

    #[test]
    fn tag_ikut_dicocokkan_dan_semua_token_wajib_cocok_dalam_entri_yang_sama() {
        let metas = vec![
            meta_with_tags("a", "Bank", "budi", &["Kantor Pusat", "Keuangan"]),
            meta_with_tags("b", "Surel", "sari", &["pribadi"]),
            meta_with_tags("c", "Toko", "andi", &["kantor"]),
        ];
        assert_eq!(ids(&search_meta(&metas, "kantor")), ["a", "c"]);
        assert_eq!(ids(&search_meta(&metas, "KANTOR PUSAT")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "pusat")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "bank kantor")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "budi keuangan")), ["a"]);
        assert_eq!(ids(&search_meta(&metas, "pribadi sari")), ["b"]);
        assert!(ids(&search_meta(&metas, "bank pribadi")).is_empty());
        assert!(ids(&search_meta(&metas, "surel kantor")).is_empty());
        assert!(ids(&search_meta(&metas, "pusat sari")).is_empty());
        assert!(ids(&search_meta(&metas, "keuangan pribadi")).is_empty());
    }
}
