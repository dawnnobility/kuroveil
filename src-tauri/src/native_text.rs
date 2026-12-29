#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DialogText {
    pub export_title: &'static str,
    pub export_filter: &'static str,
    pub backup_pick_title: &'static str,
    pub import_title: &'static str,
    pub import_filter: &'static str,
}

const ID: DialogText = DialogText {
    export_title: "Simpan cadangan terenkripsi",
    export_filter: "Cadangan Kuroveil",
    backup_pick_title: "Pilih berkas cadangan",
    import_title: "Pilih berkas impor",
    import_filter: "Berkas CSV atau JSON",
};

const EN: DialogText = DialogText {
    export_title: "Save encrypted backup",
    export_filter: "Kuroveil backup",
    backup_pick_title: "Choose backup file",
    import_title: "Choose import file",
    import_filter: "CSV or JSON files",
};

pub fn dialog_text(language: &str) -> DialogText {
    if language == "en" { EN } else { ID }
}

#[cfg(test)]
mod tests {
    use super::{DialogText, dialog_text};

    #[test]
    fn dialog_bahasa_indonesia_memakai_teks_tabel_desain() {
        let id = dialog_text("id");
        assert_eq!(id.export_title, "Simpan cadangan terenkripsi");
        assert_eq!(id.export_filter, "Cadangan Kuroveil");
        assert_eq!(id.backup_pick_title, "Pilih berkas cadangan");
        assert_eq!(id.import_title, "Pilih berkas impor");
        assert_eq!(id.import_filter, "Berkas CSV atau JSON");
    }

    #[test]
    fn dialog_bahasa_inggris_memakai_teks_tabel_desain() {
        let en = dialog_text("en");
        assert_eq!(en.export_title, "Save encrypted backup");
        assert_eq!(en.export_filter, "Kuroveil backup");
        assert_eq!(en.backup_pick_title, "Choose backup file");
        assert_eq!(en.import_title, "Choose import file");
        assert_eq!(en.import_filter, "CSV or JSON files");
    }

    #[test]
    fn dialog_bahasa_asing_atau_kosong_jatuh_ke_indonesia() {
        let expected = dialog_text("id");
        for language in ["", "fr", "EN", "en-US", "xx"] {
            let text: DialogText = dialog_text(language);
            assert_eq!(text, expected, "bahasa {language:?} harusnya fallback id");
        }
    }

    #[test]
    fn dialog_lima_string_unik_per_bahasa() {
        for language in ["id", "en"] {
            let text = dialog_text(language);
            let values = [
                text.export_title,
                text.export_filter,
                text.backup_pick_title,
                text.import_title,
                text.import_filter,
            ];
            for (i, value) in values.iter().enumerate() {
                assert!(!value.is_empty());
                assert!(
                    values.iter().skip(i + 1).all(|other| other != value),
                    "string dialog harus unik"
                );
            }
        }
    }
}
