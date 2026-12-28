#![forbid(unsafe_code)]

#[cfg(test)]
mod tests {
    #[test]
    fn crate_name_is_vault_core() {
        assert_eq!(env!("CARGO_PKG_NAME"), "vault-core");
    }
}
