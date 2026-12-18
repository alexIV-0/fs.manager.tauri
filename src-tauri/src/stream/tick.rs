//! Такт эфира (design Д3).
//!
//! Отдельный поток Rust с абсолютными дедлайнами `start + n × (1/fps)`: сон до дедлайна
//! без 2 мс, затем доуточнение коротким сном. Дедлайн считается от `n`, а не
//! прибавлением периода, поэтому опоздание одного такта не сдвигает следующие — дрейф
//! не копится. Проснулись позже дедлайна следующего такта (поток не получил процессор)
//! — пропущенные такты засчитываются потерянными и не рассылаются.
//!
//! Ворота (`TickGate`): такт `n` уходит в окно эфира, только если пакет последнего
//! отправленного такта уже пришёл. Иначе такт `n` пропускается и засчитывается
//! потерянным; на его месте зритель видит предыдущий кадр, время потока не сдвигается
//! (метки времени — от `n`). Звук от ворот не зависит: каждый отправленный такт несёт
//! `audio_from` — первый ещё не запрошенный сэмпл, и окно отдаёт звук до конца своего
//! такта, так что пропущенный такт дыры в звуке не даёт.

use std::time::{Duration, Instant};

use super::flv::AUDIO_RATE;

/// Часы такта. Настоящие — `SystemClock`; в тестах — поддельные.
pub trait Clock {
    /// Время от начала эфира.
    fn now(&self) -> Duration;
    /// Уснуть примерно на `d`; проспать дольше можно, меньше — нет.
    fn sleep(&mut self, d: Duration);
}

pub struct SystemClock {
    start: Instant,
}

impl SystemClock {
    pub fn new() -> Self {
        Self { start: Instant::now() }
    }
}

impl Clock for SystemClock {
    fn now(&self) -> Duration {
        self.start.elapsed()
    }
    fn sleep(&mut self, d: Duration) {
        std::thread::sleep(d);
    }
}

/// Запас перед дедлайном: сон до `дедлайн − 2 мс`, остаток — вторым коротким сном.
const COARSE_MARGIN: Duration = Duration::from_millis(2);

/// Дедлайн такта `n` от начала эфира. Целочисленно, без накопления ошибки.
pub fn deadline(n: u64, fps: u32) -> Duration {
    Duration::from_nanos((n as u128 * 1_000_000_000 / fps as u128) as u64)
}

/// Номер последнего такта, чей дедлайн уже наступил к `elapsed`.
pub fn due_index(elapsed: Duration, fps: u32) -> u64 {
    (elapsed.as_nanos() * fps as u128 / 1_000_000_000) as u64
}

/// Конец звука такта `n` (не включая): сэмплы `[.., audio_end(n))` нужны к концу такта.
pub fn audio_end(n: u64, fps: u32) -> u64 {
    ((n as u128 + 1) * AUDIO_RATE as u128 / fps as u128) as u64
}

/// Что делать после такта.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Continue,
    Stop,
}

/// Счётчики планировщика (ворота считают свои).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct TickCounters {
    /// Такты, по которым вызван обработчик.
    pub fired: u64,
    /// Такты, проспанные потоком (проснулись позже дедлайна следующего такта).
    pub late_skipped: u64,
    /// Наибольшее опоздание вызова относительно дедлайна.
    pub max_late: Duration,
}

fn wait_until<C: Clock>(clock: &mut C, target: Duration) {
    loop {
        let now = clock.now();
        if now >= target {
            return;
        }
        let left = target - now;
        if left > COARSE_MARGIN {
            clock.sleep(left - COARSE_MARGIN);
        } else {
            clock.sleep(left);
        }
    }
}

/// Цикл такта. `on_tick(n, late)` зовётся по дедлайну такта `n` (`late` — насколько
/// позже дедлайна). Возвращает счётчики, когда обработчик сказал `Stop`.
pub fn run<C: Clock>(clock: &mut C, fps: u32, mut on_tick: impl FnMut(u64, Duration) -> Step) -> TickCounters {
    let mut counters = TickCounters::default();
    let mut n: u64 = 0;
    loop {
        wait_until(clock, deadline(n, fps));
        let now = clock.now();
        // Проспали: берём последний наступивший такт, предыдущие — потеряны.
        let due = due_index(now, fps).max(n);
        if due > n {
            counters.late_skipped += due - n;
            n = due;
        }
        let late = now - deadline(n, fps);
        counters.max_late = counters.max_late.max(late);
        counters.fired += 1;
        if on_tick(n, late) == Step::Stop {
            return counters;
        }
        n += 1;
    }
}

/// Решение ворот по такту.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Offer {
    /// Отправить такт: звук `[audio_from, audio_from + audio_count)`.
    Send { audio_from: u64, audio_count: u64 },
    /// Пакет прошлого такта ещё не пришёл — такт потерян.
    Lost,
}

/// Ворота тактов: не больше одного кадра «в пути» (отправлен такт, пакета ещё нет).
#[derive(Debug, Clone)]
pub struct TickGate {
    fps: u32,
    /// Отправленный такт без пакета и когда он ушёл.
    in_flight: Option<(u64, Duration)>,
    /// Сколько ждать пакет, прежде чем считать его пропавшим (кодировщик выбросил кадр).
    stale_after: Duration,
    /// Звук запрошен до этого сэмпла (не включая).
    audio_requested: u64,
    pub sent: u64,
    pub lost: u64,
    /// Пакеты, которые так и не пришли за `stale_after`.
    pub stale: u64,
}

impl TickGate {
    pub fn new(fps: u32, stale_after: Duration) -> Self {
        Self { fps, in_flight: None, stale_after, audio_requested: 0, sent: 0, lost: 0, stale: 0 }
    }

    /// Такт `n` в момент `now`.
    pub fn offer(&mut self, n: u64, now: Duration) -> Offer {
        if let Some((_, sent_at)) = self.in_flight {
            if now.saturating_sub(sent_at) >= self.stale_after {
                self.in_flight = None;
                self.stale += 1;
            }
        }
        if self.in_flight.is_some() {
            self.lost += 1;
            return Offer::Lost;
        }
        let end = audio_end(n, self.fps);
        let audio_from = self.audio_requested;
        let audio_count = end.saturating_sub(audio_from);
        self.audio_requested = self.audio_requested.max(end);
        self.in_flight = Some((n, now));
        self.sent += 1;
        Offer::Send { audio_from, audio_count }
    }

    /// Пришёл пакет кадра такта `n`. Опоздавший пакет уже сданного такта ворота не
    /// трогает.
    pub fn packet(&mut self, n: u64) {
        if let Some((waiting, _)) = self.in_flight {
            if n >= waiting {
                self.in_flight = None;
            }
        }
    }

    pub fn audio_requested(&self) -> u64 {
        self.audio_requested
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Поддельные часы: сон всегда длиннее запрошенного на «случайные» 0–3 мс (как у
    /// настоящего планировщика), плюс разовые провалы по расписанию.
    struct FakeClock {
        t: Duration,
        seed: u64,
        /// (после какого момента, на сколько провалиться) — один раз.
        stalls: Vec<(Duration, Duration)>,
    }

    impl FakeClock {
        fn new() -> Self {
            Self { t: Duration::ZERO, seed: 0x9E37_79B9_7F4A_7C15, stalls: Vec::new() }
        }
        fn jitter(&mut self) -> Duration {
            self.seed = self.seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            Duration::from_micros((self.seed >> 33) % 3000)
        }
    }

    impl Clock for FakeClock {
        fn now(&self) -> Duration {
            self.t
        }
        fn sleep(&mut self, d: Duration) {
            let j = self.jitter();
            self.t += d + j;
            if let Some(pos) = self.stalls.iter().position(|(at, _)| self.t >= *at) {
                let (_, dur) = self.stalls.remove(pos);
                self.t += dur;
            }
        }
    }

    #[test]
    fn сто_тысяч_тактов_без_дрейфа() {
        const N: u64 = 100_000;
        let mut clock = FakeClock::new();
        let mut fired_at = Vec::with_capacity(N as usize);
        let counters = run(&mut clock, 30, |n, _late| {
            fired_at.push(n);
            if n + 1 >= N { Step::Stop } else { Step::Continue }
        });
        // Ни один такт не потерян на ровных часах и все по порядку.
        assert_eq!(counters.late_skipped, 0);
        assert_eq!(counters.fired, N);
        assert!(fired_at.iter().enumerate().all(|(i, n)| *n == i as u64));
        // Опоздание каждого такта — в пределах дрожания сна, не растёт со временем.
        assert!(counters.max_late < Duration::from_millis(4), "опоздание {:?}", counters.max_late);
        // Конец ровно там, где положено: 99 999 / 30 с = 3333,3 с (+ дрожание последнего сна).
        let end = clock.now();
        let expected = deadline(N - 1, 30);
        assert!(end >= expected && end - expected < Duration::from_millis(4), "конец {end:?} против {expected:?}");
        // Наивный сон по периоду на тех же часах ушёл бы на ~150 с вперёд.
        assert_eq!(expected, Duration::from_nanos(3_333_300_000_000));
    }

    #[test]
    fn провал_потока_даёт_пропуск_без_сдвига() {
        let mut clock = FakeClock::new();
        // На 100-м такте поток «засыпает» на 200 мс.
        clock.stalls.push((deadline(100, 30), Duration::from_millis(200)));
        let mut fired = Vec::new();
        let counters = run(&mut clock, 30, |n, late| {
            fired.push((n, late));
            if n >= 200 { Step::Stop } else { Step::Continue }
        });
        assert!(counters.late_skipped >= 5 && counters.late_skipped <= 7, "{counters:?}");
        assert_eq!(counters.fired + counters.late_skipped, 201);
        // После провала такты снова по расписанию: опоздание меньше одного периода.
        let after: Vec<_> = fired.iter().filter(|(n, _)| *n > 110).collect();
        assert!(after.iter().all(|(_, late)| *late < Duration::from_millis(4)));
        // Номера строго растут, дырка — ровно пропущенные такты.
        assert!(fired.windows(2).all(|w| w[1].0 > w[0].0));
    }

    #[test]
    fn дедлайны_и_звук() {
        assert_eq!(deadline(0, 30), Duration::ZERO);
        assert_eq!(deadline(30, 30), Duration::from_secs(1));
        assert_eq!(deadline(1, 30), Duration::from_nanos(33_333_333));
        assert_eq!(due_index(Duration::from_millis(999), 30), 29);
        assert_eq!(due_index(Duration::from_millis(1000), 30), 30);
        assert_eq!(audio_end(0, 30), 1470);
        assert_eq!(audio_end(29, 30), 44_100);
        // 25 к/с: 1764 сэмпла на такт.
        assert_eq!(audio_end(0, 25), 1764);
    }

    #[test]
    fn ворота_пропускают_такт_без_дыры_в_звуке() {
        let p = |ms: u64| Duration::from_millis(ms);
        let mut g = TickGate::new(30, p(500));
        assert_eq!(g.offer(0, p(0)), Offer::Send { audio_from: 0, audio_count: 1470 });
        g.packet(0);
        assert_eq!(g.offer(1, p(33)), Offer::Send { audio_from: 1470, audio_count: 1470 });
        // Пакет такта 1 опоздал — такты 2 и 3 потеряны.
        assert_eq!(g.offer(2, p(67)), Offer::Lost);
        assert_eq!(g.offer(3, p(100)), Offer::Lost);
        g.packet(1);
        // Такт 4 забирает звук пропущенных тактов: дыры нет.
        assert_eq!(g.offer(4, p(133)), Offer::Send { audio_from: 2940, audio_count: 1470 * 3 });
        assert_eq!(g.audio_requested(), audio_end(4, 30));
        assert_eq!((g.sent, g.lost, g.stale), (3, 2, 0));
        // Пакет пропал совсем: через 500 мс ворота открываются сами.
        assert_eq!(g.offer(5, p(167)), Offer::Lost);
        assert!(matches!(g.offer(20, p(700)), Offer::Send { .. }));
        assert_eq!(g.stale, 1);
        // Опоздавший пакет давно сданного такта ничего не ломает.
        g.packet(4);
        assert_eq!(g.offer(21, p(733)), Offer::Lost);
        g.packet(20);
        assert!(matches!(g.offer(22, p(767)), Offer::Send { .. }));
    }
}
