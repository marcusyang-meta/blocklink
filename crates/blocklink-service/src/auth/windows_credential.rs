//! The Windows credential blob limit is 2560 bytes, including UTF-16 expansion.
//! Keep legacy JSON readable. A small pointer replaces it only after all new
//! bytes are in the vault. No OAuth data is written to the profile index.
use keyring::{Entry, Error, Result};
use std::sync::Mutex;
use uuid::Uuid;

const PREFIX: &str = "blocklink-vault-v1:";
const CHUNK: usize = 2048;
const MAX_BYTES: usize = 256 * 1024;
static VAULT: Mutex<()> = Mutex::new(());

pub(super) struct AccountEntry(Entry);

fn invalid() -> Error {
    Error::Invalid("account".into(), "登录信息不完整，请重新登录微软账户".into())
}

struct Record {
    generation: Uuid,
    size: usize,
}

impl Record {
    fn parse(raw: &str) -> Result<Option<Self>> {
        let Some(pointer) = raw.strip_prefix(PREFIX) else { return Ok(None) };
        let (id, bytes) = pointer.split_once(':').ok_or_else(invalid)?;
        let generation = Uuid::parse_str(id).map_err(|_| invalid())?;
        let size = bytes.parse::<usize>().map_err(|_| invalid())?;
        if !(1..=MAX_BYTES).contains(&size) { return Err(invalid()); }
        Ok(Some(Self { generation, size }))
    }

    fn part(&self, index: usize) -> Result<Entry> {
        Entry::new("app.blocklink.launcher.part", &format!("{}-{index}", self.generation))
    }

    fn read(&self) -> Result<String> {
        let mut bytes = Vec::with_capacity(self.size);
        for i in 0..self.size.div_ceil(CHUNK) {
            let data = self.part(i)?.get_secret().map_err(|e| match e {
                Error::NoEntry => invalid(),
                other => other,
            })?;
            if data.len() != CHUNK.min(self.size - bytes.len()) { return Err(invalid()); }
            bytes.extend_from_slice(&data);
        }
        String::from_utf8(bytes).map_err(|_| invalid())
    }

    fn remove(&self) -> Result<()> {
        let mut failure = None;
        for i in 0..self.size.div_ceil(CHUNK) {
            match self.part(i).and_then(|part| part.delete_credential()) {
                Ok(()) | Err(Error::NoEntry) => (),
                Err(e) => failure = Some(e),
            }
        }
        failure.map_or(Ok(()), Err)
    }
}

impl AccountEntry {
    pub(super) fn new(service: &str, user: &str) -> Result<Self> {
        Entry::new(service, user).map(Self)
    }

    fn previous(&self) -> Result<Option<Record>> {
        match self.0.get_password() {
            Ok(raw) => Record::parse(&raw),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e),
        }
    }

    pub(super) fn get_password(&self) -> Result<String> {
        let _guard = VAULT.lock().map_err(|_| invalid())?;
        let raw = self.0.get_password()?;
        match Record::parse(&raw)? {
            Some(record) => record.read(),
            None => Ok(raw),
        }
    }

    pub(super) fn set_password(&self, raw: &str) -> Result<()> {
        let _guard = VAULT.lock().map_err(|_| invalid())?;
        if raw.len() > MAX_BYTES || raw.starts_with(PREFIX) { return Err(invalid()); }
        let old = self.previous()?;
        if raw.encode_utf16().count() <= 1200 {
            self.0.set_password(raw)?;
        } else {
            let record = Record { generation: Uuid::new_v4(), size: raw.len() };
            let publish = || -> Result<()> {
                for (i, data) in raw.as_bytes().chunks(CHUNK).enumerate() {
                    record.part(i)?.set_secret(data)?;
                }
                self.0.set_password(&format!("{PREFIX}{}:{}", record.generation, record.size))
            };
            if let Err(e) = publish() {
                let _ = record.remove();
                return Err(e);
            }
        }
        // An already committed refresh must not be retried with the old token.
        if let Some(record) = old { let _ = record.remove(); }
        Ok(())
    }

    pub(super) fn delete_credential(&self) -> Result<()> {
        let _guard = VAULT.lock().map_err(|_| invalid())?;
        if let Some(record) = self.previous()? { record.remove()?; }
        self.0.delete_credential()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_vault_round_trip_refresh_and_logout() {
        let key = AccountEntry::new("app.blocklink.test", &Uuid::new_v4().to_string()).unwrap();
        key.0.set_password(r#"{"old":true}"#).unwrap();
        assert_eq!(key.get_password().unwrap(), r#"{"old":true}"#);
        let long = format!("{}{}", "a".repeat(2047), "游戏🎮".repeat(1400));
        key.set_password(&long).unwrap();
        assert_eq!(key.get_password().unwrap(), long);
        let first = key.previous().unwrap().unwrap();
        assert!(key.set_password(&"a".repeat(MAX_BYTES + 1)).is_err());
        assert_eq!(key.get_password().unwrap(), long);
        key.set_password(&"b".repeat(CHUNK * 3)).unwrap();
        assert_eq!(key.get_password().unwrap(), "b".repeat(CHUNK * 3));
        assert!(matches!(first.part(0).unwrap().get_secret(), Err(Error::NoEntry)));
        let second = key.previous().unwrap().unwrap();
        second.part(1).unwrap().delete_credential().unwrap();
        assert!(key.get_password().is_err());
        key.set_password("short").unwrap();
        assert!(matches!(second.part(2).unwrap().get_secret(), Err(Error::NoEntry)));
        key.set_password(&long).unwrap();
        let last = key.previous().unwrap().unwrap();
        key.delete_credential().unwrap();
        assert!(matches!(key.get_password(), Err(Error::NoEntry)));
        for i in 0..last.size.div_ceil(CHUNK) {
            assert!(matches!(last.part(i).unwrap().get_secret(), Err(Error::NoEntry)));
        }
    }
}
