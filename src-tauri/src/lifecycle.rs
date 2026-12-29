use std::sync::mpsc::{self, Sender};
use std::thread;

#[cfg_attr(not(any(mobile, test)), allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LifecycleEvent {
    Suspended,
    Resumed,
}

pub struct LifecycleQueue {
    tx: Sender<LifecycleEvent>,
}

impl LifecycleQueue {
    pub fn start<F>(mut on_event: F) -> Self
    where
        F: FnMut(LifecycleEvent) + Send + 'static,
    {
        let (tx, rx) = mpsc::channel();
        thread::Builder::new()
            .name("kuroveil-lifecycle".into())
            .spawn(move || {
                for event in rx {
                    on_event(event);
                }
            })
            .expect("gagal menjalankan worker lifecycle");
        Self { tx }
    }

    #[cfg_attr(not(any(mobile, test)), allow(dead_code))]
    pub fn send(&self, event: LifecycleEvent) {
        let _ = self.tx.send(event);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;
    use std::sync::{Arc, Condvar, Mutex};
    use std::time::Duration;

    use super::{LifecycleEvent, LifecycleQueue};

    fn wait_for(flag: &(Mutex<bool>, Condvar)) {
        let (lock, condvar) = flag;
        let mut ready = lock.lock().unwrap();
        while !*ready {
            ready = condvar.wait(ready).unwrap();
        }
    }

    fn set_flag(flag: &(Mutex<bool>, Condvar)) {
        let (lock, condvar) = flag;
        *lock.lock().unwrap() = true;
        condvar.notify_all();
    }

    #[test]
    fn event_kedua_baru_mulai_setelah_event_pertama_selesai() {
        let started = Arc::new((Mutex::new(false), Condvar::new()));
        let release = Arc::new((Mutex::new(false), Condvar::new()));
        let log = Arc::new(Mutex::new(Vec::new()));
        let (done_tx, done_rx) = mpsc::channel();

        let handler_started = Arc::clone(&started);
        let handler_release = Arc::clone(&release);
        let handler_log = Arc::clone(&log);
        let queue = LifecycleQueue::start(move |event| {
            handler_log.lock().unwrap().push((event, "mulai"));
            if event == LifecycleEvent::Suspended {
                set_flag(&handler_started);
                wait_for(&handler_release);
            }
            handler_log.lock().unwrap().push((event, "selesai"));
            let _ = done_tx.send(event);
        });

        queue.send(LifecycleEvent::Suspended);
        wait_for(&started);
        queue.send(LifecycleEvent::Resumed);

        assert!(done_rx.recv_timeout(Duration::from_millis(100)).is_err());
        assert_eq!(
            *log.lock().unwrap(),
            vec![(LifecycleEvent::Suspended, "mulai")]
        );

        set_flag(&release);
        assert_eq!(
            done_rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            LifecycleEvent::Suspended
        );
        assert_eq!(
            done_rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            LifecycleEvent::Resumed
        );
        let entries = log.lock().unwrap().clone();
        assert_eq!(
            entries,
            vec![
                (LifecycleEvent::Suspended, "mulai"),
                (LifecycleEvent::Suspended, "selesai"),
                (LifecycleEvent::Resumed, "mulai"),
                (LifecycleEvent::Resumed, "selesai"),
            ]
        );
    }

    #[test]
    fn beberapa_pasangan_event_diproses_sesuai_urutan_masuk() {
        let (done_tx, done_rx) = mpsc::channel();
        let queue = LifecycleQueue::start(move |event| {
            let _ = done_tx.send(event);
        });
        let events = [
            LifecycleEvent::Suspended,
            LifecycleEvent::Resumed,
            LifecycleEvent::Suspended,
            LifecycleEvent::Resumed,
            LifecycleEvent::Suspended,
            LifecycleEvent::Resumed,
        ];
        for event in events {
            queue.send(event);
        }
        let received: Vec<_> = (0..events.len())
            .map(|_| done_rx.recv_timeout(Duration::from_secs(5)).unwrap())
            .collect();
        assert_eq!(received, events);
    }
}
