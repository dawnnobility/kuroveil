use vault_core::VaultError;
use vault_core::crypto::{KdfParams, Sealed};
use vault_core::envelope::Envelope;
use vault_core::key::{Key, random_hex};
use vault_core::merge::merge_vaults;
use vault_core::model::{SyncConfig, Vault};
use vault_core::sync::{ConnectCode, auth_hash, auth_key, format_connect_code, parse_connect_code};
use zeroize::Zeroizing;

use crate::engine::Engine;
use crate::error::CommandError;
use crate::sync::{
    SYNC_MAX_ATTEMPTS, SyncAction, SyncHttpRequest, SyncMeta, SyncReply, SyncStatus, WrapChoice,
    delete_request, effective_meta, generate_sync_key, get_request, parse_cloud_envelope,
    parse_revision, put_request, rotate_key_request, status_error, wrap_hash_of,
};
use crate::types::HostState;

pub(crate) enum SyncInstall {
    Update { vault: Vault },
    Unlock { dek: Key },
}

pub(crate) struct PendingSyncWrite {
    pub(crate) tx_id: u64,
    pub(crate) envelope: Envelope,
    pub(crate) install: Option<SyncInstall>,
}

pub(crate) struct WrapContext {
    pub(crate) merged: Vault,
    pub(crate) cloud_kdf: KdfParams,
    pub(crate) cloud_key_wrap: Sealed,
    pub(crate) cloud_rev: u64,
    pub(crate) base_wrap_hash: Option<String>,
    pub(crate) local_wrap_hash: String,
    pub(crate) cloud_wrap_hash: String,
    pub(crate) attempts_used: u8,
    pub(crate) last_synced_at: u64,
}

pub(crate) enum SyncFlow {
    EnablePush,
    PushCommit {
        cloud_rev: u64,
        attempts_used: u8,
    },
    AskWrapCommit {
        context: WrapContext,
    },
    DoneAfterWrite,
    PushHttp {
        attempts: u8,
    },
    Pull,
    JoinFetch {
        code: ConnectCode,
        auth_key: Zeroizing<String>,
    },
    JoinPassword {
        code: ConnectCode,
        revision: u64,
        envelope: Envelope,
        envelope_json: String,
    },
    WrapChoice {
        context: WrapContext,
    },
    RotateCommit,
    RotatePost,
    RotateProbeNew,
    RotateProbeOld,
    RotatePromote,
    RotateDropPending,
    ReconnectFetch {
        code: ConnectCode,
    },
    DisableDelete {
        attempts: u8,
        revision: u64,
    },
}

fn locked() -> CommandError {
    CommandError::from_vault(VaultError::Locked)
}

impl Engine {
    pub(crate) fn ensure_sync_idle(&self) -> Result<(), CommandError> {
        if self.pending_write.is_some()
            || self.pending_sync.is_some()
            || self.pending_sync_write.is_some()
        {
            return Err(CommandError::sync_busy());
        }
        Ok(())
    }

    pub(crate) fn clear_pending_sync(&mut self) {
        self.pending_sync = None;
        self.pending_sync_write = None;
    }

    pub fn sync_status(&mut self, host: &HostState<'_>) -> SyncStatus {
        self.enforce();
        let (active, pending_key) = match self
            .session
            .current_vault()
            .and_then(|vault| vault.sync.as_ref())
        {
            Some(config) => (true, config.pending_key.is_some()),
            None => (false, false),
        };
        let meta = host.sync_meta.as_ref();
        SyncStatus {
            active,
            revision: meta.and_then(|meta| meta.revision),
            dirty: meta.is_some_and(|meta| meta.dirty),
            last_synced_at: meta.and_then(|meta| meta.last_synced_at),
            pending_key,
            needs_wrap_choice: matches!(self.pending_sync, Some(SyncFlow::WrapChoice { .. })),
        }
    }

    pub fn sync_connect_code(
        &mut self,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<String, CommandError> {
        self.ensure_unlocked()?;
        let now = self.clock.now_ms();
        self.session
            .verify_master_password(master_password, now, host.throttle)
            .map_err(CommandError::from_vault)?;
        let config = self
            .session
            .current_vault()
            .and_then(|vault| vault.sync.as_ref())
            .ok_or_else(CommandError::sync_code_invalid)?;
        if config.pending_key.is_some()
            || host
                .sync_meta
                .as_ref()
                .and_then(|meta| meta.revision)
                .is_none()
        {
            return Err(CommandError::sync_busy());
        }
        let code = ConnectCode {
            room_id: config.room_id.clone(),
            key: config.key.clone(),
        };
        let formatted = format_connect_code(&code);
        Ok(formatted.as_str().to_string())
    }

    pub fn sync_start(
        &mut self,
        host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        self.ensure_unlocked()?;
        self.ensure_sync_idle()?;
        let Some(config) = self
            .session
            .current_vault()
            .and_then(|vault| vault.sync.as_ref())
            .cloned()
        else {
            return Ok(SyncAction::Done { changed: false });
        };
        if config.pending_key.is_some() {
            return self.probe_rotate_new();
        }
        let meta = effective_meta(host.sync_meta.as_ref());
        let auth = auth_key(config.key.as_str(), &config.room_id).map_err(CommandError::from_sync)?;
        if meta.dirty || meta.revision.is_none() {
            let local_wrap_hash = {
                let envelope = self.session.current_envelope().ok_or_else(locked)?;
                wrap_hash_of(envelope)
            };
            let wrap_matches_base = meta.revision.is_none()
                || meta.base_wrap_hash.as_deref() == Some(local_wrap_hash.as_str());
            if wrap_matches_base {
                let envelope_json = self
                    .session
                    .current_envelope_json()
                    .map_err(CommandError::from_vault)?;
                let request = put_request(&config.room_id, &auth, &envelope_json, meta.revision);
                self.pending_sync = Some(SyncFlow::PushHttp { attempts: 1 });
                Ok(SyncAction::Http(request))
            } else {
                // Pembungkus lokal berbeda dari base (mis. sisa konflik pilihan pembungkus
                // yang dibatalkan atau dimuat ulang): tarik cloud dulu tanpa If-None-Match
                // agar aturan merge/konflik yang sama yang memutuskan, bukan menimpa cloud.
                let request = get_request(&config.room_id, &auth, None);
                self.pending_sync = Some(SyncFlow::Pull);
                Ok(SyncAction::Http(request))
            }
        } else {
            let request = get_request(&config.room_id, &auth, meta.revision);
            self.pending_sync = Some(SyncFlow::Pull);
            Ok(SyncAction::Http(request))
        }
    }

    pub fn sync_rotate_start(
        &mut self,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        self.ensure_unlocked()?;
        self.ensure_sync_idle()?;
        let config = self.session_sync()?;
        if config.pending_key.is_some()
            || host
                .sync_meta
                .as_ref()
                .and_then(|meta| meta.revision)
                .is_none()
        {
            return Err(CommandError::sync_busy());
        }
        let now = self.clock.now_ms();
        self.session
            .verify_master_password(master_password, now, host.throttle)
            .map_err(CommandError::from_vault)?;
        let new_key = generate_sync_key(&mut *self.rng)?;
        let mut vault = self.session.current_vault().cloned().ok_or_else(locked)?;
        {
            let sync = vault
                .sync
                .as_mut()
                .ok_or_else(CommandError::sync_code_invalid)?;
            sync.pending_key = Some(new_key);
        }
        let envelope = self.reseal_session_vault(&vault)?;
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: Some(SyncInstall::Update { vault }),
        });
        self.pending_sync = Some(SyncFlow::RotateCommit);
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: host.sync_meta.clone(),
        })
    }

    pub fn sync_reconnect_start(
        &mut self,
        code: &str,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        self.ensure_unlocked()?;
        self.ensure_sync_idle()?;
        if self
            .session
            .current_vault()
            .and_then(|vault| vault.sync.as_ref())
            .is_some_and(|config| config.pending_key.is_some())
        {
            return Err(CommandError::sync_busy());
        }
        let parsed = parse_connect_code(code).map_err(CommandError::from_sync)?;
        let now = self.clock.now_ms();
        self.session
            .verify_master_password(master_password, now, host.throttle)
            .map_err(CommandError::from_vault)?;
        let auth =
            auth_key(parsed.key.as_str(), &parsed.room_id).map_err(CommandError::from_sync)?;
        let request = get_request(&parsed.room_id, &auth, None);
        self.pending_sync = Some(SyncFlow::ReconnectFetch { code: parsed });
        Ok(SyncAction::Http(request))
    }

    pub fn sync_detach_local(
        &mut self,
        _host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        self.ensure_unlocked()?;
        self.ensure_sync_idle()?;
        let Some(config) = self.session_sync_opt() else {
            return Ok(SyncAction::Done { changed: false });
        };
        if config.pending_key.is_some() {
            return Err(CommandError::sync_busy());
        }
        let mut vault = self.session.current_vault().cloned().ok_or_else(locked)?;
        vault.sync = None;
        let envelope = self.reseal_session_vault(&vault)?;
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: Some(SyncInstall::Update { vault }),
        });
        self.pending_sync = Some(SyncFlow::DoneAfterWrite);
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: None,
        })
    }

    pub fn sync_disable_start(
        &mut self,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        self.ensure_unlocked()?;
        self.ensure_sync_idle()?;
        let config = self.session_sync()?;
        if config.pending_key.is_some() {
            return Err(CommandError::sync_busy());
        }
        let Some(revision) = host
            .sync_meta
            .as_ref()
            .and_then(|meta| meta.revision)
        else {
            return Err(CommandError::sync_busy());
        };
        let now = self.clock.now_ms();
        self.session
            .verify_master_password(master_password, now, host.throttle)
            .map_err(CommandError::from_vault)?;
        let auth = auth_key(config.key.as_str(), &config.room_id).map_err(CommandError::from_sync)?;
        let request = delete_request(&config.room_id, &auth, revision);
        self.pending_sync = Some(SyncFlow::DisableDelete {
            attempts: 1,
            revision,
        });
        Ok(SyncAction::Http(request))
    }

    fn session_sync(&self) -> Result<SyncConfig, CommandError> {
        self.session_sync_opt()
            .ok_or_else(CommandError::sync_code_invalid)
    }

    fn session_sync_opt(&self) -> Option<SyncConfig> {
        self.session
            .current_vault()
            .and_then(|vault| vault.sync.clone())
    }

    fn reseal_session_vault(&mut self, vault: &Vault) -> Result<Envelope, CommandError> {
        let template = self.session.current_envelope().cloned().ok_or_else(locked)?;
        self.reseal_for_local(&template, vault)
    }

    pub fn sync_enable(
        &mut self,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        self.ensure_unlocked()?;
        self.ensure_sync_idle()?;
        if self
            .session
            .current_vault()
            .is_some_and(|vault| vault.sync.is_some())
        {
            return Err(CommandError::sync_busy());
        }
        let now = self.clock.now_ms();
        self.session
            .verify_master_password(master_password, now, host.throttle)
            .map_err(CommandError::from_vault)?;
        let room_id = random_hex(16, &mut *self.rng).map_err(|_| CommandError::internal())?;
        let key = generate_sync_key(&mut *self.rng)?;
        let mut vault = self.session.current_vault().cloned().ok_or_else(locked)?;
        vault.sync = Some(SyncConfig {
            room_id,
            key,
            pending_key: None,
        });
        let envelope = {
            let current = self.session.current_envelope().cloned().ok_or_else(locked)?;
            let dek = self.session.current_dek().ok_or_else(locked)?;
            current
                .reseal_payload(
                    &vault,
                    dek,
                    current.kdf.clone(),
                    current.key_wrap.clone(),
                    &mut *self.rng,
                )
                .map_err(CommandError::from_vault)?
        };
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: Some(SyncInstall::Update { vault }),
        });
        self.pending_sync = Some(SyncFlow::EnablePush);
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: Some(SyncMeta {
                revision: None,
                dirty: true,
                last_synced_at: None,
                base_wrap_hash: None,
            }),
        })
    }

    pub fn sync_join_start(
        &mut self,
        code: &str,
        host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        self.enforce();
        if host.has_vault {
            return Err(CommandError::from_vault(VaultError::AlreadyExists));
        }
        self.ensure_sync_idle()?;
        let parsed = parse_connect_code(code).map_err(CommandError::from_sync)?;
        let auth = auth_key(parsed.key.as_str(), &parsed.room_id).map_err(CommandError::from_sync)?;
        let request = get_request(&parsed.room_id, &auth, None);
        self.pending_sync = Some(SyncFlow::JoinFetch {
            code: parsed,
            auth_key: auth,
        });
        Ok(SyncAction::Http(request))
    }

    pub fn sync_resume(
        &mut self,
        reply: SyncReply,
        host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        let now = self.clock.now_ms();
        match reply {
            SyncReply::Http { status, body } => match self.pending_sync.as_ref() {
                Some(SyncFlow::PushHttp { attempts }) => {
                    let attempts = *attempts;
                    self.ensure_unlocked()?;
                    self.pending_sync = None;
                    self.resume_push_http(attempts, status, body, host, now)
                }
                Some(SyncFlow::Pull) => {
                    self.ensure_unlocked()?;
                    self.pending_sync = None;
                    self.resume_pull_http(status, body, host)
                }
                Some(SyncFlow::RotatePost) => {
                    self.ensure_unlocked()?;
                    self.pending_sync = None;
                    self.resume_rotate_post(status, host)
                }
                Some(SyncFlow::RotateProbeNew) => {
                    self.ensure_unlocked()?;
                    self.pending_sync = None;
                    self.resume_rotate_probe_new(status, host)
                }
                Some(SyncFlow::RotateProbeOld) => {
                    self.ensure_unlocked()?;
                    self.pending_sync = None;
                    self.resume_rotate_probe_old(status, host)
                }
                Some(SyncFlow::ReconnectFetch { .. }) => {
                    self.ensure_unlocked()?;
                    let Some(SyncFlow::ReconnectFetch { code }) = self.pending_sync.take() else {
                        return Err(CommandError::internal());
                    };
                    self.resume_reconnect_fetch(code, status, body, host, now)
                }
                Some(SyncFlow::DisableDelete { .. }) => {
                    self.ensure_unlocked()?;
                    let Some(SyncFlow::DisableDelete { attempts, revision }) =
                        self.pending_sync.take()
                    else {
                        return Err(CommandError::internal());
                    };
                    let _base_revision = revision;
                    self.resume_disable_delete(attempts, status, body)
                }
                Some(SyncFlow::JoinFetch { .. }) => {
                    let Some(SyncFlow::JoinFetch { code, auth_key }) = self.pending_sync.take()
                    else {
                        return Err(CommandError::internal());
                    };
                    let _ = auth_key;
                    self.resume_join_fetch(code, status, body)
                }
                _ => Err(CommandError::internal()),
            },
            SyncReply::WrapChoice(choice) => match self.pending_sync.as_ref() {
                Some(SyncFlow::WrapChoice { .. }) => {
                    self.ensure_unlocked()?;
                    let Some(SyncFlow::WrapChoice { context }) = self.pending_sync.take() else {
                        return Err(CommandError::internal());
                    };
                    self.resume_wrap_choice(context, choice)
                }
                _ => Err(CommandError::internal()),
            },
            SyncReply::Password(password) => {
                // Ambil flow sebelum validasi agar jalur galat (throttle, sandi
                // salah, mismatch) tidak meninggalkan sinkronisasi setengah jalan.
                if !matches!(
                    self.pending_sync.as_ref(),
                    Some(SyncFlow::JoinPassword { .. })
                ) {
                    return Err(CommandError::internal());
                }
                let Some(SyncFlow::JoinPassword {
                    code,
                    revision,
                    envelope,
                    envelope_json,
                }) = self.pending_sync.take()
                else {
                    return Err(CommandError::internal());
                };
                self.resume_join_password(
                    code,
                    revision,
                    envelope,
                    envelope_json,
                    password,
                    host,
                    now,
                )
            }
        }
    }

    pub fn sync_commit_write(
        &mut self,
        tx_id: u64,
        host: &mut HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        let tx_matches = self
            .pending_sync_write
            .as_ref()
            .is_some_and(|pending| pending.tx_id == tx_id);
        if !tx_matches {
            return Err(CommandError::internal());
        }
        let flow_matches = matches!(
            self.pending_sync.as_ref(),
            Some(
                SyncFlow::EnablePush
                    | SyncFlow::PushCommit { .. }
                    | SyncFlow::AskWrapCommit { .. }
                    | SyncFlow::DoneAfterWrite
                    | SyncFlow::RotateCommit
                    | SyncFlow::RotatePromote
                    | SyncFlow::RotateDropPending
            )
        );
        if !flow_matches {
            return Err(CommandError::internal());
        }
        let needs_unlocked = !matches!(
            self.pending_sync_write
                .as_ref()
                .and_then(|pending| pending.install.as_ref()),
            Some(SyncInstall::Unlock { .. })
        );
        if needs_unlocked {
            self.ensure_unlocked()?;
        }
        let Some(flow) = self.pending_sync.take() else {
            return Err(CommandError::internal());
        };
        let Some(pending) = self.pending_sync_write.take() else {
            self.pending_sync = Some(flow);
            return Err(CommandError::internal());
        };
        let now = self.clock.now_ms();
        let PendingSyncWrite {
            envelope, install, ..
        } = pending;
        match install {
            Some(SyncInstall::Update { vault }) => {
                let leased = self
                    .session
                    .commit_merged_with(vault, envelope, now)
                    .map_err(CommandError::from_vault)?;
                if leased {
                    self.clipboard_clear_requested = true;
                }
            }
            Some(SyncInstall::Unlock { dek }) => {
                self.session
                    .unlock_with_dek(&envelope, &dek, now)
                    .map_err(CommandError::from_vault)?;
            }
            None => {}
        }
        match flow {
            SyncFlow::EnablePush => {
                let request = self.put_from_session(None)?;
                self.pending_sync = Some(SyncFlow::PushHttp { attempts: 1 });
                Ok(SyncAction::Http(request))
            }
            SyncFlow::PushCommit {
                cloud_rev,
                attempts_used,
            } => {
                let request = self.put_from_session(Some(cloud_rev))?;
                self.pending_sync = Some(SyncFlow::PushHttp {
                    attempts: attempts_used.saturating_add(1),
                });
                Ok(SyncAction::Http(request))
            }
            SyncFlow::AskWrapCommit { context } => {
                let local_wrap_hash = context.local_wrap_hash.clone();
                let cloud_wrap_hash = context.cloud_wrap_hash.clone();
                self.pending_sync = Some(SyncFlow::WrapChoice { context });
                Ok(SyncAction::AskWrapChoice {
                    local_wrap_hash,
                    cloud_wrap_hash,
                })
            }
            SyncFlow::DoneAfterWrite => Ok(SyncAction::Done { changed: true }),
            SyncFlow::RotateCommit => {
                let request = self.rotate_from_session()?;
                self.pending_sync = Some(SyncFlow::RotatePost);
                Ok(SyncAction::Http(request))
            }
            SyncFlow::RotatePromote => {
                let expected = host.sync_meta.as_ref().and_then(|meta| meta.revision);
                let request = self.put_from_session(expected)?;
                self.pending_sync = Some(SyncFlow::PushHttp { attempts: 1 });
                Ok(SyncAction::Http(request))
            }
            SyncFlow::RotateDropPending => Err(CommandError::sync_unauthorized()),
            _ => Err(CommandError::internal()),
        }
    }

    pub fn sync_abort(&mut self, tx_id: u64) {
        if self
            .pending_sync_write
            .as_ref()
            .is_some_and(|pending| pending.tx_id == tx_id)
        {
            self.clear_pending_sync();
        }
    }

    pub fn sync_cancel(&mut self) {
        self.clear_pending_sync();
    }

    pub fn commit_any_write(
        &mut self,
        tx_id: u64,
        host: &mut HostState<'_>,
    ) -> Result<Option<SyncAction>, CommandError> {
        if self
            .pending_sync_write
            .as_ref()
            .is_some_and(|pending| pending.tx_id == tx_id)
        {
            return self.sync_commit_write(tx_id, host).map(Some);
        }
        if self
            .pending_write
            .as_ref()
            .is_some_and(|pending| pending.tx_id() == tx_id)
        {
            self.commit_write(tx_id, host.throttle)?;
            return Ok(None);
        }
        Err(CommandError::internal())
    }

    pub fn abort_any_write(&mut self, tx_id: u64) {
        if self
            .pending_sync_write
            .as_ref()
            .is_some_and(|pending| pending.tx_id == tx_id)
        {
            self.sync_abort(tx_id);
            return;
        }
        if self
            .pending_write
            .as_ref()
            .is_some_and(|pending| pending.tx_id() == tx_id)
        {
            self.abort_write(tx_id);
        }
    }

    pub(crate) fn merge_cloud_envelope(
        &mut self,
        body: Option<&str>,
        attempts_used: u8,
        base_wrap_hash: Option<String>,
    ) -> Result<SyncAction, CommandError> {
        self.ensure_unlocked()?;
        let parsed = parse_cloud_envelope(body)?;
        let cloud_envelope = Envelope::from_json(&parsed.envelope)
            .ok_or_else(CommandError::sync_cloud_unreadable)?;
        let session_vault_id = self.session.vault_id().ok_or_else(locked)?.to_string();
        if cloud_envelope.vault_id != session_vault_id {
            return Err(CommandError::sync_cloud_mismatch());
        }
        let local_vault = self.session.current_vault().cloned().ok_or_else(locked)?;
        let local_envelope = self.session.current_envelope().cloned().ok_or_else(locked)?;
        let cloud_vault = {
            let dek = self.session.current_dek().ok_or_else(locked)?;
            cloud_envelope
                .open_payload_with_dek(dek)
                .map_err(|_| CommandError::sync_cloud_unreadable())?
        };
        let (merged, _outcome) = merge_vaults(&local_vault, &cloud_vault);
        let now = self.clock.now_ms();
        self.prepare_wrap_merge(
            merged,
            &local_envelope,
            &cloud_envelope,
            parsed.revision,
            base_wrap_hash,
            attempts_used,
            now,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn prepare_wrap_merge(
        &mut self,
        merged: Vault,
        local_envelope: &Envelope,
        cloud_envelope: &Envelope,
        cloud_rev: u64,
        base_wrap_hash: Option<String>,
        attempts_used: u8,
        now: u64,
    ) -> Result<SyncAction, CommandError> {
        let local_hash = wrap_hash_of(local_envelope);
        let cloud_hash = wrap_hash_of(cloud_envelope);
        let base_matches_cloud = base_wrap_hash.as_deref() == Some(cloud_hash.as_str());
        let base_matches_local = base_wrap_hash.as_deref() == Some(local_hash.as_str());
        if cloud_hash == local_hash || base_matches_cloud {
            let envelope = self.reseal_for_local(local_envelope, &merged)?;
            return self.prepare_merge_write(
                merged,
                envelope,
                cloud_rev,
                base_wrap_hash,
                attempts_used,
                now,
            );
        }
        if base_matches_local {
            let envelope = self.reseal_with_cloud(local_envelope, &merged, cloud_envelope)?;
            return self.prepare_merge_write(
                merged,
                envelope,
                cloud_rev,
                base_wrap_hash,
                attempts_used,
                now,
            );
        }
        let envelope = self.reseal_for_local(local_envelope, &merged)?;
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        let meta = SyncMeta {
            revision: Some(cloud_rev),
            dirty: true,
            last_synced_at: Some(now),
            base_wrap_hash: base_wrap_hash.clone(),
        };
        let context = WrapContext {
            merged: merged.clone(),
            cloud_kdf: cloud_envelope.kdf.clone(),
            cloud_key_wrap: cloud_envelope.key_wrap.clone(),
            cloud_rev,
            base_wrap_hash,
            local_wrap_hash: local_hash,
            cloud_wrap_hash: cloud_hash,
            attempts_used,
            last_synced_at: now,
        };
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: Some(SyncInstall::Update { vault: merged }),
        });
        self.pending_sync = Some(SyncFlow::AskWrapCommit { context });
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: Some(meta),
        })
    }

    fn reseal_for_local(
        &mut self,
        local_envelope: &Envelope,
        vault: &Vault,
    ) -> Result<Envelope, CommandError> {
        let dek = self.session.current_dek().ok_or_else(locked)?;
        local_envelope
            .reseal_payload(
                vault,
                dek,
                local_envelope.kdf.clone(),
                local_envelope.key_wrap.clone(),
                &mut *self.rng,
            )
            .map_err(CommandError::from_vault)
    }

    fn reseal_with_cloud(
        &mut self,
        template: &Envelope,
        vault: &Vault,
        cloud_envelope: &Envelope,
    ) -> Result<Envelope, CommandError> {
        let dek = self.session.current_dek().ok_or_else(locked)?;
        template
            .reseal_payload(
                vault,
                dek,
                cloud_envelope.kdf.clone(),
                cloud_envelope.key_wrap.clone(),
                &mut *self.rng,
            )
            .map_err(CommandError::from_vault)
    }

    fn prepare_merge_write(
        &mut self,
        merged: Vault,
        envelope: Envelope,
        cloud_rev: u64,
        base_wrap_hash: Option<String>,
        attempts_used: u8,
        now: u64,
    ) -> Result<SyncAction, CommandError> {
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        let meta = SyncMeta {
            revision: Some(cloud_rev),
            dirty: true,
            last_synced_at: Some(now),
            base_wrap_hash,
        };
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: Some(SyncInstall::Update { vault: merged }),
        });
        self.pending_sync = Some(SyncFlow::PushCommit {
            cloud_rev,
            attempts_used,
        });
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: Some(meta),
        })
    }

    fn prepare_push_success_write(
        &mut self,
        revision: u64,
        now: u64,
    ) -> Result<SyncAction, CommandError> {
        let envelope = self.session.current_envelope().cloned().ok_or_else(locked)?;
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        let meta = SyncMeta {
            revision: Some(revision),
            dirty: false,
            last_synced_at: Some(now),
            base_wrap_hash: Some(wrap_hash_of(&envelope)),
        };
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: None,
        });
        self.pending_sync = Some(SyncFlow::DoneAfterWrite);
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: Some(meta),
        })
    }

    fn resume_push_http(
        &mut self,
        attempts: u8,
        status: u16,
        body: Option<String>,
        host: &HostState<'_>,
        now: u64,
    ) -> Result<SyncAction, CommandError> {
        match status {
            200 | 201 => {
                let revision = parse_revision(body.as_deref())?;
                self.prepare_push_success_write(revision, now)
            }
            409 => {
                if attempts >= SYNC_MAX_ATTEMPTS {
                    return Err(CommandError::sync_conflict());
                }
                let base = host
                    .sync_meta
                    .as_ref()
                    .and_then(|meta| meta.base_wrap_hash.clone());
                self.merge_cloud_envelope(body.as_deref(), attempts, base)
            }
            other => Err(status_error(other)),
        }
    }

    fn resume_pull_http(
        &mut self,
        status: u16,
        body: Option<String>,
        host: &HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        match status {
            304 => Ok(SyncAction::Done { changed: false }),
            200 => {
                let base = host
                    .sync_meta
                    .as_ref()
                    .and_then(|meta| meta.base_wrap_hash.clone());
                self.merge_cloud_envelope(body.as_deref(), 0, base)
            }
            other => Err(status_error(other)),
        }
    }

    fn resume_join_fetch(
        &mut self,
        code: ConnectCode,
        status: u16,
        body: Option<String>,
    ) -> Result<SyncAction, CommandError> {
        if status != 200 {
            return Err(status_error(status));
        }
        let parsed = parse_cloud_envelope(body.as_deref())?;
        let Some(envelope) = Envelope::from_json(&parsed.envelope) else {
            return Err(CommandError::sync_cloud_unreadable());
        };
        self.pending_sync = Some(SyncFlow::JoinPassword {
            code,
            revision: parsed.revision,
            envelope,
            envelope_json: parsed.envelope,
        });
        Ok(SyncAction::AskPassword)
    }

    #[allow(clippy::too_many_arguments)]
    fn resume_join_password(
        &mut self,
        code: ConnectCode,
        revision: u64,
        envelope: Envelope,
        envelope_json: String,
        password: String,
        host: &mut HostState<'_>,
        now: u64,
    ) -> Result<SyncAction, CommandError> {
        let password = Zeroizing::new(password);
        host.throttle.check(now).map_err(CommandError::from_vault)?;
        let Ok((vault, dek, _)) = envelope.unlock_with_schema(password.as_str()) else {
            host.throttle.register_failure(now);
            return Err(CommandError::from_vault(VaultError::InvalidCredentials));
        };
        host.throttle.reset();
        let matches = vault.sync.as_ref().is_some_and(|config| {
            config.room_id == code.room_id && config.key.as_str() == code.key.as_str()
        });
        if !matches {
            self.pending_sync = None;
            return Err(CommandError::sync_cloud_mismatch());
        }
        self.pending_sync = None;
        let meta = SyncMeta {
            revision: Some(revision),
            dirty: false,
            last_synced_at: Some(now),
            base_wrap_hash: Some(wrap_hash_of(&envelope)),
        };
        let tx_id = self.allocate_tx_id();
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: Some(SyncInstall::Unlock { dek }),
        });
        self.pending_sync = Some(SyncFlow::DoneAfterWrite);
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: Some(meta),
        })
    }

    fn resume_wrap_choice(
        &mut self,
        context: WrapContext,
        choice: WrapChoice,
    ) -> Result<SyncAction, CommandError> {
        match choice {
            WrapChoice::Local => {
                let request = self.put_from_session(Some(context.cloud_rev))?;
                self.pending_sync = Some(SyncFlow::PushHttp {
                    attempts: context.attempts_used.saturating_add(1),
                });
                Ok(SyncAction::Http(request))
            }
            WrapChoice::Cloud => {
                let template = self.session.current_envelope().cloned().ok_or_else(locked)?;
                let envelope = {
                    let dek = self.session.current_dek().ok_or_else(locked)?;
                    template
                        .reseal_payload(
                            &context.merged,
                            dek,
                            context.cloud_kdf.clone(),
                            context.cloud_key_wrap.clone(),
                            &mut *self.rng,
                        )
                        .map_err(CommandError::from_vault)?
                };
                let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
                let tx_id = self.allocate_tx_id();
                let meta = SyncMeta {
                    revision: Some(context.cloud_rev),
                    dirty: true,
                    last_synced_at: Some(context.last_synced_at),
                    base_wrap_hash: context.base_wrap_hash.clone(),
                };
                self.pending_sync_write = Some(PendingSyncWrite {
                    tx_id,
                    envelope,
                    install: Some(SyncInstall::Update {
                        vault: context.merged,
                    }),
                });
                self.pending_sync = Some(SyncFlow::PushCommit {
                    cloud_rev: context.cloud_rev,
                    attempts_used: context.attempts_used,
                });
                Ok(SyncAction::Write {
                    tx_id,
                    envelope_json,
                    sync_meta: Some(meta),
                })
            }
        }
    }

    fn rotate_from_session(&self) -> Result<SyncHttpRequest, CommandError> {
        let config = self.session_sync()?;
        let pending = config
            .pending_key
            .as_ref()
            .ok_or_else(CommandError::internal)?;
        let old_auth =
            auth_key(config.key.as_str(), &config.room_id).map_err(CommandError::from_sync)?;
        let new_auth =
            auth_key(pending.as_str(), &config.room_id).map_err(CommandError::from_sync)?;
        Ok(rotate_key_request(
            &config.room_id,
            &old_auth,
            &auth_hash(&new_auth),
        ))
    }

    fn probe_rotate_new(&mut self) -> Result<SyncAction, CommandError> {
        let config = self.session_sync()?;
        let pending = config
            .pending_key
            .as_ref()
            .ok_or_else(CommandError::internal)?;
        let auth =
            auth_key(pending.as_str(), &config.room_id).map_err(CommandError::from_sync)?;
        let request = get_request(&config.room_id, &auth, None);
        self.pending_sync = Some(SyncFlow::RotateProbeNew);
        Ok(SyncAction::Http(request))
    }

    fn probe_rotate_old(&mut self) -> Result<SyncAction, CommandError> {
        let config = self.session_sync()?;
        let auth =
            auth_key(config.key.as_str(), &config.room_id).map_err(CommandError::from_sync)?;
        let request = get_request(&config.room_id, &auth, None);
        self.pending_sync = Some(SyncFlow::RotateProbeOld);
        Ok(SyncAction::Http(request))
    }

    fn resume_rotate_post(
        &mut self,
        status: u16,
        host: &HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        match status {
            200 => self.prepare_rotate_promote(host),
            0 => self.probe_rotate_new(),
            401 => Err(CommandError::sync_unauthorized()),
            other => Err(status_error(other)),
        }
    }

    fn resume_rotate_probe_new(
        &mut self,
        status: u16,
        host: &HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        match status {
            200 | 304 => self.prepare_rotate_promote(host),
            401 => self.probe_rotate_old(),
            other => Err(status_error(other)),
        }
    }

    fn resume_rotate_probe_old(
        &mut self,
        status: u16,
        host: &HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        match status {
            200 | 304 => {
                let request = self.rotate_from_session()?;
                self.pending_sync = Some(SyncFlow::RotatePost);
                Ok(SyncAction::Http(request))
            }
            401 => self.prepare_rotate_drop(host),
            other => Err(status_error(other)),
        }
    }

    fn prepare_rotate_promote(
        &mut self,
        host: &HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        let mut vault = self.session.current_vault().cloned().ok_or_else(locked)?;
        {
            let sync = vault
                .sync
                .as_mut()
                .ok_or_else(CommandError::sync_code_invalid)?;
            let pending = sync.pending_key.take().ok_or_else(CommandError::internal)?;
            sync.key = pending;
        }
        let envelope = self.reseal_session_vault(&vault)?;
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        let mut meta = effective_meta(host.sync_meta.as_ref());
        meta.dirty = true;
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: Some(SyncInstall::Update { vault }),
        });
        self.pending_sync = Some(SyncFlow::RotatePromote);
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: Some(meta),
        })
    }

    fn prepare_rotate_drop(
        &mut self,
        host: &HostState<'_>,
    ) -> Result<SyncAction, CommandError> {
        let mut vault = self.session.current_vault().cloned().ok_or_else(locked)?;
        {
            let sync = vault
                .sync
                .as_mut()
                .ok_or_else(CommandError::sync_code_invalid)?;
            sync.pending_key = None;
        }
        let envelope = self.reseal_session_vault(&vault)?;
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        self.pending_sync_write = Some(PendingSyncWrite {
            tx_id,
            envelope,
            install: Some(SyncInstall::Update { vault }),
        });
        self.pending_sync = Some(SyncFlow::RotateDropPending);
        Ok(SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta: host.sync_meta.clone(),
        })
    }

    fn resume_reconnect_fetch(
        &mut self,
        code: ConnectCode,
        status: u16,
        body: Option<String>,
        host: &HostState<'_>,
        now: u64,
    ) -> Result<SyncAction, CommandError> {
        if status != 200 {
            return Err(status_error(status));
        }
        let parsed = parse_cloud_envelope(body.as_deref())?;
        let Some(cloud_envelope) = Envelope::from_json(&parsed.envelope) else {
            return Err(CommandError::sync_cloud_unreadable());
        };
        let session_vault_id = self.session.vault_id().ok_or_else(locked)?.to_string();
        if cloud_envelope.vault_id != session_vault_id {
            return Err(CommandError::sync_cloud_mismatch());
        }
        let local_vault = self.session.current_vault().cloned().ok_or_else(locked)?;
        let local_envelope = self.session.current_envelope().cloned().ok_or_else(locked)?;
        let cloud_vault = {
            let dek = self.session.current_dek().ok_or_else(locked)?;
            cloud_envelope
                .open_payload_with_dek(dek)
                .map_err(|_| CommandError::sync_cloud_unreadable())?
        };
        let matches = cloud_vault.sync.as_ref().is_some_and(|config| {
            config.room_id == code.room_id && config.key.as_str() == code.key.as_str()
        });
        if !matches {
            return Err(CommandError::sync_cloud_mismatch());
        }
        let (mut merged, _outcome) = merge_vaults(&local_vault, &cloud_vault);
        merged.sync = Some(SyncConfig {
            room_id: code.room_id.clone(),
            key: code.key.clone(),
            pending_key: None,
        });
        let base = host
            .sync_meta
            .as_ref()
            .and_then(|meta| meta.base_wrap_hash.clone());
        self.prepare_wrap_merge(
            merged,
            &local_envelope,
            &cloud_envelope,
            parsed.revision,
            base,
            0,
            now,
        )
    }

    fn resume_disable_delete(
        &mut self,
        attempts: u8,
        status: u16,
        body: Option<String>,
    ) -> Result<SyncAction, CommandError> {
        match status {
            204 => {
                let mut vault = self.session.current_vault().cloned().ok_or_else(locked)?;
                vault.sync = None;
                let envelope = self.reseal_session_vault(&vault)?;
                let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
                let tx_id = self.allocate_tx_id();
                self.pending_sync_write = Some(PendingSyncWrite {
                    tx_id,
                    envelope,
                    install: Some(SyncInstall::Update { vault }),
                });
                self.pending_sync = Some(SyncFlow::DoneAfterWrite);
                Ok(SyncAction::Write {
                    tx_id,
                    envelope_json,
                    sync_meta: None,
                })
            }
            409 => {
                let new_revision = parse_revision(body.as_deref())?;
                if attempts >= SYNC_MAX_ATTEMPTS {
                    return Err(CommandError::sync_conflict());
                }
                let config = self.session_sync()?;
                let auth = auth_key(config.key.as_str(), &config.room_id)
                    .map_err(CommandError::from_sync)?;
                let request = delete_request(&config.room_id, &auth, new_revision);
                self.pending_sync = Some(SyncFlow::DisableDelete {
                    attempts: attempts + 1,
                    revision: new_revision,
                });
                Ok(SyncAction::Http(request))
            }
            other => Err(status_error(other)),
        }
    }

    fn put_from_session(&self, expected: Option<u64>) -> Result<SyncHttpRequest, CommandError> {
        let config = self
            .session
            .current_vault()
            .and_then(|vault| vault.sync.as_ref())
            .ok_or_else(CommandError::sync_code_invalid)?;
        let auth =
            auth_key(config.key.as_str(), &config.room_id).map_err(CommandError::from_sync)?;
        let envelope_json = self
            .session
            .current_envelope_json()
            .map_err(CommandError::from_vault)?;
        Ok(put_request(&config.room_id, &auth, &envelope_json, expected))
    }
}
