use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tokio::sync::broadcast;
use tokio::task::JoinHandle;

use crate::models::ResolvedAudio;

const CIRCUIT_FAILURE_THRESHOLD: u32 = 4;
const CIRCUIT_OPEN_DURATION: Duration = Duration::from_secs(45);
const NORMAL_PRIMARY_GRACE_MS: u64 = 550;
const DEGRADED_PRIMARY_GRACE_MS: u64 = 240;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformHealthSnapshot {
    pub platform: String,
    pub score: u8,
    pub resolve_ok: u64,
    pub resolve_fail: u64,
    pub play_ok: u64,
    pub play_fail: u64,
    pub avg_latency_ms: u64,
    pub consecutive_failures: u32,
    pub circuit_open: bool,
    pub circuit_remaining_secs: u64,
}

#[derive(Debug, Default, Clone)]
struct PlatformStats {
    resolve_ok: u64,
    resolve_fail: u64,
    play_ok: u64,
    play_fail: u64,
    latency_sum_ms: u64,
    latency_samples: u64,
    consecutive_failures: u32,
    circuit_until: Option<Instant>,
}

impl PlatformStats {
    fn avg_latency_ms(&self) -> u64 {
        if self.latency_samples == 0 {
            0
        } else {
            self.latency_sum_ms / self.latency_samples
        }
    }

    fn is_circuit_open(&self, now: Instant) -> bool {
        self.circuit_until.is_some_and(|until| until > now)
    }

    fn circuit_remaining_secs(&self, now: Instant) -> u64 {
        match self.circuit_until {
            Some(until) if until > now => until.duration_since(now).as_secs().max(1),
            _ => 0,
        }
    }

    fn score(&self, now: Instant) -> u8 {
        if self.is_circuit_open(now) {
            return 10u8.saturating_sub(self.consecutive_failures.min(5) as u8);
        }
        let resolve_total = self.resolve_ok + self.resolve_fail;
        let play_total = self.play_ok + self.play_fail;
        if resolve_total == 0 && play_total == 0 {
            return 80;
        }
        let resolve_rate = if resolve_total > 0 {
            self.resolve_ok as f64 / resolve_total as f64
        } else {
            0.8
        };
        let play_rate = if play_total > 0 {
            self.play_ok as f64 / play_total as f64
        } else {
            resolve_rate
        };
        let mut score = (resolve_rate * 45.0 + play_rate * 55.0).round() as i32;
        let avg_lat = self.avg_latency_ms();
        if avg_lat > 450 {
            let penalty = (((avg_lat - 450) as f64) / 100.0).round() as i32;
            score -= penalty.min(25);
        }
        score -= (self.consecutive_failures as i32) * 10;
        score.clamp(0, 100) as u8
    }

    fn record_latency(&mut self, latency_ms: u64) {
        let clamped = latency_ms.min(15_000);
        // Keep EMA-like bounded history so recent network conditions matter
        if self.latency_samples >= 40 {
            self.latency_sum_ms = self.avg_latency_ms() * 19 + clamped;
            self.latency_samples = 20;
        } else {
            self.latency_sum_ms = self.latency_sum_ms.saturating_add(clamped);
            self.latency_samples += 1;
        }
    }

    fn record_success(&mut self, now: Instant, latency_ms: Option<u64>) {
        self.consecutive_failures = 0;
        self.circuit_until = None;
        if let Some(ms) = latency_ms {
            self.record_latency(ms);
        }
        let _ = now;
    }

    fn record_failure(&mut self, now: Instant) {
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        if self.consecutive_failures >= CIRCUIT_FAILURE_THRESHOLD {
            self.circuit_until = Some(now + CIRCUIT_OPEN_DURATION);
        }
    }

    fn to_snapshot(&self, platform: &str, now: Instant) -> PlatformHealthSnapshot {
        PlatformHealthSnapshot {
            platform: platform.to_string(),
            score: self.score(now),
            resolve_ok: self.resolve_ok,
            resolve_fail: self.resolve_fail,
            play_ok: self.play_ok,
            play_fail: self.play_fail,
            avg_latency_ms: self.avg_latency_ms(),
            consecutive_failures: self.consecutive_failures,
            circuit_open: self.is_circuit_open(now),
            circuit_remaining_secs: self.circuit_remaining_secs(now),
        }
    }
}

#[derive(Debug, Default)]
pub struct SourceHealthTracker {
    stats: HashMap<String, PlatformStats>,
}

const TRACKED_PLATFORMS: &[&str] = &["netease", "migu", "kugou", "kuwo", "qq", "bilibili", "custom"];

impl SourceHealthTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn record_resolve_at(&mut self, platform: &str, ok: bool, latency_ms: u64, now: Instant) {
        let entry = self.stats.entry(platform.to_string()).or_default();
        if ok {
            entry.resolve_ok += 1;
            entry.record_success(now, Some(latency_ms));
        } else {
            entry.resolve_fail += 1;
            entry.record_latency(latency_ms);
            entry.record_failure(now);
        }
    }

    pub fn record_playback_at(
        &mut self,
        platform: &str,
        ok: bool,
        latency_ms: Option<u64>,
        now: Instant,
    ) {
        let entry = self.stats.entry(platform.to_string()).or_default();
        if ok {
            entry.play_ok += 1;
            entry.record_success(now, latency_ms);
        } else {
            entry.play_fail += 1;
            if let Some(ms) = latency_ms {
                entry.record_latency(ms);
            }
            entry.record_failure(now);
        }
    }

    pub fn is_circuit_open_at(&self, platform: &str, now: Instant) -> bool {
        self.stats
            .get(platform)
            .is_some_and(|s| s.is_circuit_open(now))
    }

    pub fn score_at(&self, platform: &str, now: Instant) -> u8 {
        self.stats
            .get(platform)
            .map(|s| s.score(now))
            .unwrap_or(80)
    }

    pub fn primary_grace_ms_at(&self, platform: &str, now: Instant) -> u64 {
        let Some(s) = self.stats.get(platform) else {
            return NORMAL_PRIMARY_GRACE_MS;
        };
        if s.is_circuit_open(now) {
            return 0;
        }
        if s.consecutive_failures >= 2 || s.avg_latency_ms() > 900 {
            return DEGRADED_PRIMARY_GRACE_MS;
        }
        NORMAL_PRIMARY_GRACE_MS
    }

    pub fn rank_fallbacks_at(
        &self,
        origin: &str,
        candidates: &[&str],
        now: Instant,
    ) -> Vec<String> {
        let mut all: Vec<String> = candidates
            .iter()
            .filter(|&&p| p != origin)
            .map(|&p| p.to_string())
            .collect();
        let healthy: Vec<String> = all
            .iter()
            .filter(|p| !self.is_circuit_open_at(p, now))
            .cloned()
            .collect();
        let mut selected = if healthy.is_empty() {
            std::mem::take(&mut all)
        } else {
            healthy
        };
        selected.sort_by(|a, b| self.score_at(b, now).cmp(&self.score_at(a, now)));
        selected
    }

    pub fn snapshots_at(&self, now: Instant) -> Vec<PlatformHealthSnapshot> {
        let mut out = Vec::new();
        for &p in TRACKED_PLATFORMS {
            let st = self.stats.get(p).cloned().unwrap_or_default();
            out.push(st.to_snapshot(p, now));
        }
        out
    }

    pub fn reset(&mut self) {
        self.stats.clear();
    }
}

static GLOBAL_HEALTH: OnceLock<Mutex<SourceHealthTracker>> = OnceLock::new();

fn global_health() -> &'static Mutex<SourceHealthTracker> {
    GLOBAL_HEALTH.get_or_init(|| Mutex::new(SourceHealthTracker::new()))
}

pub fn record_resolve(platform: &str, ok: bool, latency_ms: u64) {
    if let Ok(mut g) = global_health().lock() {
        g.record_resolve_at(platform, ok, latency_ms, Instant::now());
    }
}

pub fn record_playback(platform: &str, ok: bool, latency_ms: Option<u64>) {
    if let Ok(mut g) = global_health().lock() {
        g.record_playback_at(platform, ok, latency_ms, Instant::now());
    }
}

pub fn is_circuit_open(platform: &str) -> bool {
    global_health()
        .lock()
        .map(|g| g.is_circuit_open_at(platform, Instant::now()))
        .unwrap_or(false)
}

pub fn primary_grace_ms(platform: &str) -> u64 {
    global_health()
        .lock()
        .map(|g| g.primary_grace_ms_at(platform, Instant::now()))
        .unwrap_or(NORMAL_PRIMARY_GRACE_MS)
}

pub fn rank_fallbacks(origin: &str, candidates: &[&str]) -> Vec<String> {
    global_health()
        .lock()
        .map(|g| g.rank_fallbacks_at(origin, candidates, Instant::now()))
        .unwrap_or_else(|_| {
            candidates
                .iter()
                .filter(|&&p| p != origin)
                .map(|&p| p.to_string())
                .collect()
        })
}

pub fn snapshots() -> Vec<PlatformHealthSnapshot> {
    global_health()
        .lock()
        .map(|g| g.snapshots_at(Instant::now()))
        .unwrap_or_default()
}

pub fn reset() {
    if let Ok(mut g) = global_health().lock() {
        g.reset();
    }
}

/// RAII 取消守卫：胜出者产生或函数提前返回时，自动 abort 所有仍在途的无效并发请求。
pub struct TaskGuard {
    handles: Vec<JoinHandle<()>>,
}

impl TaskGuard {
    pub fn new() -> Self {
        Self {
            handles: Vec::new(),
        }
    }

    pub fn push(&mut self, handle: JoinHandle<()>) {
        self.handles.push(handle);
    }

    pub fn abort_all(&mut self) {
        for handle in self.handles.drain(..) {
            handle.abort();
        }
    }
}

impl Default for TaskGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for TaskGuard {
    fn drop(&mut self) {
        self.abort_all();
    }
}

/// Rust 侧单飞并发复用：同一 cache_key 的并发解析请求只向网络发一次，其余调用方直接复用结果。
#[derive(Default)]
pub struct InFlightResolve {
    map: Mutex<HashMap<String, PendingResolve>>,
}

struct PendingResolve {
    tx: broadcast::Sender<Option<ResolvedAudio>>,
    fresh: bool,
}

pub enum InFlightSlot<'a> {
    Leader(InFlightLeaderGuard<'a>),
    Follower(broadcast::Receiver<Option<ResolvedAudio>>),
}

pub struct InFlightLeaderGuard<'a> {
    owner: &'a InFlightResolve,
    key: String,
    tx: Option<broadcast::Sender<Option<ResolvedAudio>>>,
}

impl<'a> InFlightLeaderGuard<'a> {
    pub fn is_current(&self) -> bool {
        self.owner.map.lock().ok().is_some_and(|map| {
            map.get(&self.key).is_some_and(|entry| {
                self.tx.as_ref().is_some_and(|tx| entry.tx.same_channel(tx))
            })
        })
    }

    fn finish(&mut self, result: Option<ResolvedAudio>) {
        if let Some(tx) = self.tx.take() {
            if let Ok(mut map) = self.owner.map.lock() {
                // 刷新可取代旧的在途请求，旧结果只允许通知原有等待者。
                if map.get(&self.key).is_some_and(|entry| entry.tx.same_channel(&tx)) {
                    map.remove(&self.key);
                }
            }
            let _ = tx.send(result);
        }
    }

    pub fn complete(mut self, result: Option<ResolvedAudio>) {
        self.finish(result);
    }
}

impl Drop for InFlightLeaderGuard<'_> {
    fn drop(&mut self) {
        self.finish(None);
    }
}

impl InFlightResolve {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn clear(&self) {
        if let Ok(mut map) = self.map.lock() {
            map.clear();
        }
    }

    pub fn acquire<'a>(&'a self, key: &str, fresh: bool) -> InFlightSlot<'a> {
        let mut map = self.map.lock().expect("in-flight lock poisoned");
        if let Some(existing) = map.get(key) {
            if !fresh || existing.fresh {
                return InFlightSlot::Follower(existing.tx.subscribe());
            }
        }
        let (tx, _rx) = broadcast::channel(1);
        map.insert(key.to_string(), PendingResolve { tx: tx.clone(), fresh });
        InFlightSlot::Leader(InFlightLeaderGuard {
            owner: self,
            key: key.to_string(),
            tx: Some(tx),
        })
    }
}

static GLOBAL_IN_FLIGHT: OnceLock<InFlightResolve> = OnceLock::new();

pub fn in_flight() -> &'static InFlightResolve {
    GLOBAL_IN_FLIGHT.get_or_init(InFlightResolve::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Album, Artist, Song};

    fn sample_audio(source: &str) -> ResolvedAudio {
        ResolvedAudio {
            url: format!("http://127.0.0.1/test/{source}"),
            raw_url: format!("https://example.test/{source}.mp3"),
            matched: Song {
                id: 1,
                name: "Test".to_string(),
                artists: vec![Artist {
                    id: 1,
                    name: "Artist".to_string(),
                    pic_url: None,
                }],
                album: Album {
                    id: 1,
                    name: "Album".to_string(),
                    pic_url: String::new(),
                },
                duration: 180000,
                fee: Some(0),
                url: None,
                platform: Some(source.to_string()),
                platform_id: Some("1".to_string()),
                qualities: None,
                local_path: None,
                format: None,
            },
            source: source.to_string(),
        }
    }

    #[test]
    fn health_score_reacts_to_playback_failures_and_latency() {
        let mut tracker = SourceHealthTracker::new();
        let now = Instant::now();
        assert_eq!(tracker.score_at("netease", now), 80);

        tracker.record_resolve_at("netease", true, 200, now);
        tracker.record_playback_at("netease", true, Some(220), now);
        assert!(tracker.score_at("netease", now) >= 95);

        tracker.record_playback_at("netease", false, Some(1800), now);
        tracker.record_playback_at("netease", false, Some(1800), now);
        assert!(tracker.score_at("netease", now) < 60);
    }

    #[test]
    fn circuit_breaker_opens_after_four_failures_and_recovers_on_success() {
        let mut tracker = SourceHealthTracker::new();
        let t0 = Instant::now();
        for _ in 0..3 {
            tracker.record_resolve_at("qq", false, 800, t0);
            assert!(!tracker.is_circuit_open_at("qq", t0));
        }
        assert_eq!(tracker.primary_grace_ms_at("qq", t0), DEGRADED_PRIMARY_GRACE_MS);

        tracker.record_resolve_at("qq", false, 800, t0);
        assert!(tracker.is_circuit_open_at("qq", t0));
        assert_eq!(tracker.primary_grace_ms_at("qq", t0), 0);
        assert!(tracker.score_at("qq", t0) <= 15);

        // After cooldown elapses, half-open recovery allows probing again
        let t_after = t0 + CIRCUIT_OPEN_DURATION + Duration::from_secs(1);
        assert!(!tracker.is_circuit_open_at("qq", t_after));

        // Any success immediately clears circuit & failure counter
        tracker.record_resolve_at("qq", true, 300, t0 + Duration::from_secs(5));
        assert!(!tracker.is_circuit_open_at("qq", t0 + Duration::from_secs(5)));
        assert_eq!(
            tracker.primary_grace_ms_at("qq", t0 + Duration::from_secs(5)),
            NORMAL_PRIMARY_GRACE_MS
        );
    }

    #[test]
    fn fallbacks_skip_circuit_open_and_sort_by_score() {
        let mut tracker = SourceHealthTracker::new();
        let now = Instant::now();
        for _ in 0..4 {
            tracker.record_resolve_at("qq", false, 600, now);
        }
        tracker.record_resolve_at("kugou", true, 180, now);
        tracker.record_playback_at("kugou", true, Some(200), now);

        let ranked = tracker.rank_fallbacks_at("netease", &["netease", "qq", "kugou"], now);
        assert_eq!(ranked, vec!["kugou".to_string()]);

        // If all fallbacks are circuit-open, keep all as last-resort candidates
        for _ in 0..4 {
            tracker.record_resolve_at("kugou", false, 600, now);
        }
        let resort = tracker.rank_fallbacks_at("netease", &["netease", "qq", "kugou"], now);
        assert_eq!(resort.len(), 2);
    }

    #[tokio::test]
    async fn in_flight_deduplicates_concurrent_callers() {
        let inflight = InFlightResolve::new();
        let leader = match inflight.acquire("netease:1:high:auto", false) {
            InFlightSlot::Leader(g) => g,
            InFlightSlot::Follower(_) => panic!("expected leader"),
        };
        let mut follower = match inflight.acquire("netease:1:high:auto", false) {
            InFlightSlot::Follower(rx) => rx,
            InFlightSlot::Leader(_) => panic!("expected follower"),
        };

        leader.complete(Some(sample_audio("netease")));
        let received = follower.recv().await.expect("should receive result");
        assert_eq!(received.unwrap().source, "netease");

        // After completion, next acquire becomes a fresh leader
        assert!(matches!(
            inflight.acquire("netease:1:high:auto", false),
            InFlightSlot::Leader(_)
        ));
    }

    #[tokio::test]
    async fn task_guard_aborts_pending_tasks_on_drop() {
        let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag_c = flag.clone();
        {
            let mut guard = TaskGuard::new();
            guard.push(tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(200)).await;
                flag_c.store(true, std::sync::atomic::Ordering::SeqCst);
            }));
        }
        tokio::time::sleep(Duration::from_millis(260)).await;
        assert!(!flag.load(std::sync::atomic::Ordering::SeqCst));
    }

    #[tokio::test]
    async fn fresh_acquire_supersedes_pending_prefetch() {
        let inflight = InFlightResolve::new();
        let key = "netease:99:high:auto";

        let old_leader = match inflight.acquire(key, false) {
            InFlightSlot::Leader(g) => g,
            InFlightSlot::Follower(_) => panic!("expected initial leader"),
        };
        let mut old_follower = match inflight.acquire(key, false) {
            InFlightSlot::Follower(rx) => rx,
            InFlightSlot::Leader(_) => panic!("expected follower on prefetch"),
        };
        assert!(old_leader.is_current());

        let new_leader = match inflight.acquire(key, true) {
            InFlightSlot::Leader(g) => g,
            InFlightSlot::Follower(_) => panic!("expected fresh acquire to supersede prefetch"),
        };
        assert!(!old_leader.is_current());
        assert!(new_leader.is_current());

        // Completing old leader notifies its original follower but must not evict new_leader
        old_leader.complete(Some(sample_audio("netease")));
        let old_res = old_follower.recv().await.expect("old follower receives stale result");
        assert_eq!(old_res.unwrap().source, "netease");
        assert!(new_leader.is_current());

        // Subsequent callers must still follow new_leader while it is active
        let mut new_follower = match inflight.acquire(key, false) {
            InFlightSlot::Follower(rx) => rx,
            InFlightSlot::Leader(_) => panic!("new_leader should still own key in map"),
        };
        new_leader.complete(Some(sample_audio("qq")));
        let new_res = new_follower.recv().await.expect("new follower receives fresh result");
        assert_eq!(new_res.unwrap().source, "qq");
    }

    #[tokio::test]
    async fn clear_removes_in_flight_entries() {
        let inflight = InFlightResolve::new();
        let key = "netease:100:high:auto";

        let old_leader = match inflight.acquire(key, false) {
            InFlightSlot::Leader(g) => g,
            InFlightSlot::Follower(_) => panic!("expected initial leader"),
        };
        assert!(old_leader.is_current());

        inflight.clear();
        assert!(!old_leader.is_current());

        let new_leader = match inflight.acquire(key, false) {
            InFlightSlot::Leader(g) => g,
            InFlightSlot::Follower(_) => panic!("expected new leader after clear"),
        };
        assert!(new_leader.is_current());

        old_leader.complete(Some(sample_audio("netease")));
        assert!(new_leader.is_current());
        new_leader.complete(Some(sample_audio("kugou")));
    }
}
