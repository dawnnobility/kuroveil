pub trait Clock: Send + Sync {
    fn now_ms(&self) -> u64;
    fn monotonic_ms(&self) -> u64;
}
