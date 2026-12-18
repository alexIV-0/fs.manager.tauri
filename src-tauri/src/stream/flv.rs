//! FLV-писатель эфира (design Д2, муксер м1).
//!
//! Rust сам собирает FLV и пишет его в stdin ffmpeg (`-f flv -i pipe:0 -c:v copy -c:a aac`):
//! - видео — готовые пакеты H.264 из `VideoEncoder` окна эфира (формат `avc`, то есть
//!   AVCC: NAL-единицы с длиной впереди), заголовок AVC — из `avcC`
//!   (`decoderConfig.description` первого пакета);
//! - звук — сырой PCM s16le 44,1 кГц стерео. Во FLV нет флага 48 кГц, поэтому 44,1;
//!   при 30 к/с это ровно 1470 сэмплов на такт. В AAC его переводит ffmpeg.
//!
//! Метки времени явные: видео — время такта `n / fps`, звук — номер первого сэмпла
//! блока. Пропущенный такт = дольше стоит предыдущий кадр, а звук и картинка не
//! расходятся, потому что оба считаются от одного счёта, а не от часов.

/// Частота звука эфира. Во FLV — флаг «44 кГц», он и значит 44 100.
pub const AUDIO_RATE: u32 = 44_100;
/// Каналов звука (стерео, перемежённый).
pub const AUDIO_CHANNELS: u32 = 2;
/// Байт на сэмпл стерео s16le.
pub const BYTES_PER_FRAME: usize = 4;

/// Тип тега FLV.
pub const TAG_AUDIO: u8 = 8;
pub const TAG_VIDEO: u8 = 9;
pub const TAG_SCRIPT: u8 = 18;

/// Байт звукового тега: SoundFormat 3 (линейный PCM, little endian) | SoundRate 3
/// (44 кГц) | SoundSize 1 (16 бит) | SoundType 1 (стерео) = `0x3F`.
pub const PCM_S16LE_44K_STEREO: u8 = (3 << 4) | (3 << 2) | (1 << 1) | 1;

/// Первый байт видеотега: тип кадра (1 — опорный, 2 — промежуточный) и кодек 7 (AVC).
const VIDEO_KEY_AVC: u8 = 0x17;
const VIDEO_INTER_AVC: u8 = 0x27;
/// AVCPacketType.
const AVC_SEQUENCE_HEADER: u8 = 0;
const AVC_NALU: u8 = 1;
const AVC_END_OF_SEQUENCE: u8 = 2;

/// Заголовок файла + `PreviousTagSize0` (13 байт).
pub fn header(has_audio: bool, has_video: bool) -> Vec<u8> {
    let flags = (if has_audio { 0x04 } else { 0 }) | (if has_video { 0x01 } else { 0 });
    let mut out = Vec::with_capacity(13);
    out.extend_from_slice(b"FLV");
    out.push(1); // версия
    out.push(flags);
    out.extend_from_slice(&9u32.to_be_bytes()); // длина заголовка
    out.extend_from_slice(&0u32.to_be_bytes()); // PreviousTagSize0
    out
}

/// Один тег: 11 байт заголовка, данные, `PreviousTagSize` (11 + длина данных).
///
/// Метка времени — 24 младших бита и отдельный старший байт (TimestampExtended):
/// без него метки переполнились бы через 4 ч 39 мин эфира.
pub fn tag(tag_type: u8, ts_ms: u32, data: &[u8]) -> Vec<u8> {
    let size = data.len() as u32;
    debug_assert!(size < (1 << 24), "тег FLV длиннее 16 МБ");
    let mut out = Vec::with_capacity(11 + data.len() + 4);
    out.push(tag_type);
    out.extend_from_slice(&size.to_be_bytes()[1..]);
    out.extend_from_slice(&ts_ms.to_be_bytes()[1..]);
    out.push((ts_ms >> 24) as u8);
    out.extend_from_slice(&[0, 0, 0]); // StreamID
    out.extend_from_slice(data);
    out.extend_from_slice(&(11 + size).to_be_bytes());
    out
}

/// Время такта `n` в миллисекундах, без накопления ошибки (считается от `n`, а не
/// прибавлением 33 мс).
pub fn tick_ms(n: u64, fps: u32) -> u32 {
    ((n as u128 * 1000 + fps as u128 / 2) / fps as u128) as u32
}

/// Время сэмпла в миллисекундах (44,1 кГц).
pub fn sample_ms(sample: u64) -> u32 {
    ((sample as u128 * 1000 + AUDIO_RATE as u128 / 2) / AUDIO_RATE as u128) as u32
}

/// Проверка `avcC` (AVCDecoderConfigurationRecord): версия 1, есть SPS.
pub fn validate_avcc(avcc: &[u8]) -> Result<(), String> {
    if avcc.len() < 7 {
        return Err(format!("avcC слишком короткий: {} байт", avcc.len()));
    }
    if avcc[0] != 1 {
        return Err(format!("avcC: версия {}, ожидалась 1", avcc[0]));
    }
    if avcc[5] & 0x1f == 0 {
        return Err("avcC без SPS".into());
    }
    Ok(())
}

/// Тег «заголовок AVC»: `0x17 0x00 CTS(0)` + avcC как есть.
pub fn avc_sequence_header(ts_ms: u32, avcc: &[u8]) -> Vec<u8> {
    let mut data = Vec::with_capacity(5 + avcc.len());
    data.extend_from_slice(&[VIDEO_KEY_AVC, AVC_SEQUENCE_HEADER, 0, 0, 0]);
    data.extend_from_slice(avcc);
    tag(TAG_VIDEO, ts_ms, &data)
}

/// Тег с кадром: тип кадра, `AVCPacketType = 1`, CompositionTime (24 бита со знаком),
/// дальше пакет AVCC как есть.
pub fn avc_nalu(ts_ms: u32, key: bool, cts_ms: i32, payload: &[u8]) -> Vec<u8> {
    let mut data = Vec::with_capacity(5 + payload.len());
    data.push(if key { VIDEO_KEY_AVC } else { VIDEO_INTER_AVC });
    data.push(AVC_NALU);
    data.extend_from_slice(&cts_ms.to_be_bytes()[1..]);
    data.extend_from_slice(payload);
    tag(TAG_VIDEO, ts_ms, &data)
}

/// Тег «конец последовательности AVC» — в конце эфира.
pub fn avc_end_of_sequence(ts_ms: u32) -> Vec<u8> {
    tag(TAG_VIDEO, ts_ms, &[VIDEO_KEY_AVC, AVC_END_OF_SEQUENCE, 0, 0, 0])
}

/// Тег со звуком: байт формата `0x3F` + сэмплы s16le стерео.
pub fn pcm_audio(ts_ms: u32, pcm: &[u8]) -> Vec<u8> {
    let mut data = Vec::with_capacity(1 + pcm.len());
    data.push(PCM_S16LE_44K_STEREO);
    data.extend_from_slice(pcm);
    tag(TAG_AUDIO, ts_ms, &data)
}

/// Что положить в `onMetaData`.
#[derive(Debug, Clone)]
pub struct StreamMeta {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub video_kbps: u32,
}

/// `onMetaData` (AMF0): ffmpeg по нему сразу заводит оба потока, не дожидаясь пробы.
pub fn metadata_tag(meta: &StreamMeta) -> Vec<u8> {
    fn amf_string(out: &mut Vec<u8>, s: &str) {
        out.extend_from_slice(&(s.len() as u16).to_be_bytes());
        out.extend_from_slice(s.as_bytes());
    }
    let mut data = Vec::new();
    data.push(0x02); // строка
    amf_string(&mut data, "onMetaData");
    let entries: Vec<(&str, Option<f64>, Option<bool>)> = vec![
        ("duration", Some(0.0), None),
        ("width", Some(meta.width as f64), None),
        ("height", Some(meta.height as f64), None),
        ("framerate", Some(meta.fps as f64), None),
        ("videodatarate", Some(meta.video_kbps as f64), None),
        ("videocodecid", Some(7.0), None),
        ("audiocodecid", Some(3.0), None),
        ("audiosamplerate", Some(AUDIO_RATE as f64), None),
        ("audiosamplesize", Some(16.0), None),
        ("stereo", None, Some(true)),
    ];
    data.push(0x08); // ECMA-массив
    data.extend_from_slice(&(entries.len() as u32).to_be_bytes());
    for (key, num, flag) in entries {
        amf_string(&mut data, key);
        if let Some(v) = num {
            data.push(0x00);
            data.extend_from_slice(&v.to_be_bytes());
        } else if let Some(b) = flag {
            data.push(0x01);
            data.push(b as u8);
        }
    }
    data.extend_from_slice(&[0, 0, 0x09]); // конец объекта
    tag(TAG_SCRIPT, 0, &data)
}

/// Состояние писателя на один поток ffmpeg: заголовок, текущий avcC, позиция звука.
///
/// Новый процесс ffmpeg (переподключение) — новый `FlvMuxer`: поток начинается с
/// заголовка и с опорного кадра.
#[derive(Debug)]
pub struct FlvMuxer {
    meta: StreamMeta,
    started: bool,
    avcc: Option<Vec<u8>>,
    /// Следующий ожидаемый сэмпл звука.
    audio_next: u64,
    /// Метка последнего видеотега — для конца последовательности.
    last_video_ms: u32,
    /// Был ли уже кадр после заголовка (первый обязан быть опорным).
    had_key: bool,
}

/// Итог записи звукового блока.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct AudioWrite {
    pub bytes: Vec<u8>,
    /// Сэмплов тишины, вставленных на место дыры.
    pub gap_samples: u64,
    /// Сэмплов, отброшенных как уже записанные (наложение).
    pub overlap_samples: u64,
}

impl FlvMuxer {
    pub fn new(meta: StreamMeta) -> Self {
        Self { meta, started: false, avcc: None, audio_next: 0, last_video_ms: 0, had_key: false }
    }

    /// Заголовок файла и `onMetaData` — один раз, в начале потока.
    pub fn start(&mut self) -> Vec<u8> {
        if self.started {
            return Vec::new();
        }
        self.started = true;
        let mut out = header(true, true);
        out.extend(metadata_tag(&self.meta));
        out
    }

    /// Пакет кадра такта `n`. `avcc` — у первого пакета и при смене настроек
    /// кодировщика: тогда перед кадром уходит новый заголовок AVC.
    pub fn video(&mut self, n: u64, key: bool, avcc: Option<&[u8]>, payload: &[u8]) -> Result<Vec<u8>, String> {
        let ts = tick_ms(n, self.meta.fps);
        let mut out = self.start();
        if let Some(cfg) = avcc {
            if self.avcc.as_deref() != Some(cfg) {
                validate_avcc(cfg)?;
                out.extend(avc_sequence_header(ts, cfg));
                self.avcc = Some(cfg.to_vec());
            }
        }
        if self.avcc.is_none() {
            return Err("пакет видео до avcC: первый пакет кодировщика обязан нести decoderConfig.description".into());
        }
        if !self.had_key && !key {
            return Err("первый кадр потока не опорный".into());
        }
        self.had_key = true;
        out.extend(avc_nalu(ts, key, 0, payload));
        self.last_video_ms = ts;
        Ok(out)
    }

    /// Блок PCM с сэмпла `from`. Дыра перед блоком заполняется тишиной, наложение
    /// отрезается: звук в потоке непрерывен при любом поведении окна.
    pub fn audio(&mut self, from: u64, pcm: &[u8]) -> AudioWrite {
        let mut res = AudioWrite::default();
        let frames = (pcm.len() / BYTES_PER_FRAME) as u64;
        let mut out = self.start();
        let mut data = pcm;
        let mut start = from;
        if from > self.audio_next {
            let gap = from - self.audio_next;
            res.gap_samples = gap;
            // Тишину кладём кусками не длиннее секунды — тег FLV ограничен 16 МБ.
            let mut left = gap;
            while left > 0 {
                let chunk = left.min(AUDIO_RATE as u64);
                let silence = vec![0u8; chunk as usize * BYTES_PER_FRAME];
                out.extend(pcm_audio(sample_ms(self.audio_next), &silence));
                self.audio_next += chunk;
                left -= chunk;
            }
        } else if from < self.audio_next {
            let skip = (self.audio_next - from).min(frames);
            res.overlap_samples = skip;
            data = &pcm[skip as usize * BYTES_PER_FRAME..];
            start = from + skip;
        }
        let usable = data.len() / BYTES_PER_FRAME * BYTES_PER_FRAME;
        if usable > 0 {
            out.extend(pcm_audio(sample_ms(start), &data[..usable]));
            self.audio_next = start + (usable / BYTES_PER_FRAME) as u64;
        }
        res.bytes = out;
        res
    }

    /// Конец последовательности — перед закрытием stdin.
    pub fn finish(&mut self) -> Vec<u8> {
        if !self.started || self.avcc.is_none() {
            return Vec::new();
        }
        avc_end_of_sequence(self.last_video_ms)
    }

    pub fn audio_next(&self) -> u64 {
        self.audio_next
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// avcC с одним SPS и одним PPS (High 4.0, как `avc1.640028`).
    fn sample_avcc() -> Vec<u8> {
        let sps = [0x67, 0x64, 0x00, 0x28, 0xac, 0xd9];
        let pps = [0x68, 0xeb, 0xe3, 0xcb];
        let mut v = vec![1, 0x64, 0x00, 0x28, 0xff, 0xe1];
        v.extend_from_slice(&(sps.len() as u16).to_be_bytes());
        v.extend_from_slice(&sps);
        v.push(1);
        v.extend_from_slice(&(pps.len() as u16).to_be_bytes());
        v.extend_from_slice(&pps);
        v
    }

    fn meta() -> StreamMeta {
        StreamMeta { width: 1920, height: 1080, fps: 30, video_kbps: 6000 }
    }

    /// Разбор тегов обратно: (тип, метка, данные). Заодно проверяет PreviousTagSize.
    fn parse_tags(mut b: &[u8]) -> Vec<(u8, u32, Vec<u8>)> {
        let mut tags = Vec::new();
        while !b.is_empty() {
            let ty = b[0];
            let size = u32::from_be_bytes([0, b[1], b[2], b[3]]) as usize;
            let ts = u32::from_be_bytes([b[7], b[4], b[5], b[6]]);
            assert_eq!(&b[8..11], &[0, 0, 0], "StreamID");
            let data = b[11..11 + size].to_vec();
            let prev = u32::from_be_bytes(b[11 + size..15 + size].try_into().unwrap());
            assert_eq!(prev as usize, 11 + size, "PreviousTagSize");
            tags.push((ty, ts, data));
            b = &b[15 + size..];
        }
        tags
    }

    #[test]
    fn заголовок_файла() {
        let h = header(true, true);
        assert_eq!(h, vec![b'F', b'L', b'V', 1, 0x05, 0, 0, 0, 9, 0, 0, 0, 0]);
        assert_eq!(header(false, true)[4], 0x01);
        assert_eq!(header(true, false)[4], 0x04);
    }

    #[test]
    fn тег_avc_из_avcc() {
        let avcc = sample_avcc();
        let t = avc_sequence_header(0, &avcc);
        let tags = parse_tags(&t);
        assert_eq!(tags.len(), 1);
        let (ty, ts, data) = &tags[0];
        assert_eq!(*ty, TAG_VIDEO);
        assert_eq!(*ts, 0);
        assert_eq!(&data[..5], &[0x17, 0x00, 0, 0, 0]);
        assert_eq!(&data[5..], &avcc[..]);
        assert!(validate_avcc(&avcc).is_ok());
        assert!(validate_avcc(&[1, 2, 3]).is_err());
        let mut bad = avcc.clone();
        bad[0] = 0;
        assert!(validate_avcc(&bad).is_err());
    }

    #[test]
    fn кадр_опорный_и_промежуточный() {
        let payload = [0, 0, 0, 2, 0x65, 0x88];
        let key = parse_tags(&avc_nalu(33, true, 0, &payload));
        assert_eq!(&key[0].2[..5], &[0x17, 0x01, 0, 0, 0]);
        assert_eq!(&key[0].2[5..], &payload);
        let inter = parse_tags(&avc_nalu(67, false, -1, &payload));
        assert_eq!(&inter[0].2[..5], &[0x27, 0x01, 0xff, 0xff, 0xff]);
    }

    #[test]
    fn метки_времени() {
        // Такты 30 к/с: 0, 33, 67, 100 … и ровно 1000 на 30-м; ошибка не копится.
        assert_eq!(tick_ms(0, 30), 0);
        assert_eq!(tick_ms(1, 30), 33);
        assert_eq!(tick_ms(2, 30), 67);
        assert_eq!(tick_ms(30, 30), 1000);
        assert_eq!(tick_ms(216_000, 30), 7_200_000); // 2 часа
        // Звук: 1470 сэмплов = один такт.
        assert_eq!(sample_ms(1470), 33);
        assert_eq!(sample_ms(44_100), 1000);
        assert_eq!(sample_ms(1470 * 216_000), 7_200_000);
        for n in 0..10_000u64 {
            assert_eq!(sample_ms(n * 1470), tick_ms(n, 30), "такт {n}: звук и видео разошлись");
        }
        // Старший байт метки (после 4 ч 39 мин).
        let ts = 0x0123_4567u32;
        let t = tag(TAG_VIDEO, ts, &[1]);
        assert_eq!(&t[4..8], &[0x23, 0x45, 0x67, 0x01]);
        assert_eq!(parse_tags(&t)[0].1, ts);
    }

    #[test]
    fn флаги_pcm_44_кгц() {
        assert_eq!(PCM_S16LE_44K_STEREO, 0x3F);
        let pcm = vec![1u8; 1470 * 4];
        let tags = parse_tags(&pcm_audio(1000, &pcm));
        let (ty, ts, data) = &tags[0];
        assert_eq!(*ty, TAG_AUDIO);
        assert_eq!(*ts, 1000);
        assert_eq!(data[0], 0x3F);
        // Разбор байта: формат 3 (PCM LE), частота 3 (44 кГц), 16 бит, стерео.
        assert_eq!(data[0] >> 4, 3);
        assert_eq!((data[0] >> 2) & 3, 3);
        assert_eq!((data[0] >> 1) & 1, 1);
        assert_eq!(data[0] & 1, 1);
        assert_eq!(data.len(), 1 + 1470 * 4);
    }

    #[test]
    fn метаданные_amf() {
        let t = metadata_tag(&meta());
        let tags = parse_tags(&t);
        let (ty, ts, data) = &tags[0];
        assert_eq!(*ty, TAG_SCRIPT);
        assert_eq!(*ts, 0);
        assert_eq!(&data[..13], b"\x02\x00\x0aonMetaData");
        assert_eq!(data[13], 0x08);
        assert_eq!(&data[data.len() - 3..], &[0, 0, 9]);
        // width = 1920.0 (AMF0 number)
        let key = b"\x00\x05width\x00";
        let pos = data.windows(key.len()).position(|w| w == key).expect("width");
        let num = f64::from_be_bytes(data[pos + key.len()..pos + key.len() + 8].try_into().unwrap());
        assert_eq!(num, 1920.0);
    }

    #[test]
    fn писатель_поток_целиком() {
        let mut m = FlvMuxer::new(meta());
        let avcc = sample_avcc();
        // Видео до avcC — ошибка; первый кадр не опорный — ошибка.
        assert!(m.video(0, true, None, &[0, 0, 0, 1, 0x65]).is_err());
        let mut m = FlvMuxer::new(meta());
        assert!(m.video(0, false, Some(&avcc), &[0, 0, 0, 1, 0x41]).is_err());

        let mut m = FlvMuxer::new(meta());
        let mut stream = Vec::new();
        stream.extend(m.audio(0, &vec![0u8; 1470 * 4]).bytes);
        stream.extend(m.video(0, true, Some(&avcc), &[0, 0, 0, 1, 0x65]).unwrap());
        stream.extend(m.audio(1470, &vec![0u8; 1470 * 4]).bytes);
        // Тот же avcC повторно — заголовок AVC не дублируется.
        stream.extend(m.video(1, false, Some(&avcc), &[0, 0, 0, 1, 0x41]).unwrap());
        stream.extend(m.finish());

        assert_eq!(&stream[..13], &header(true, true)[..]);
        let tags = parse_tags(&stream[13..]);
        let kinds: Vec<(u8, u32)> = tags.iter().map(|t| (t.0, t.1)).collect();
        assert_eq!(
            kinds,
            vec![
                (TAG_SCRIPT, 0),
                (TAG_AUDIO, 0),
                (TAG_VIDEO, 0), // заголовок AVC
                (TAG_VIDEO, 0),
                (TAG_AUDIO, 33),
                (TAG_VIDEO, 33),
                (TAG_VIDEO, 33), // конец последовательности
            ]
        );
        assert_eq!(tags[2].2[1], AVC_SEQUENCE_HEADER);
        assert_eq!(tags[6].2[1], AVC_END_OF_SEQUENCE);
        assert_eq!(m.audio_next(), 2940);

        // Новый avcC (кодировщик перенастроен) — новый заголовок перед кадром.
        let mut other = avcc.clone();
        other[3] = 0x2a;
        let t = parse_tags(&m.video(60, true, Some(&other), &[0, 0, 0, 1, 0x65]).unwrap());
        assert_eq!(t.len(), 2);
        assert_eq!(t[0].2[1], AVC_SEQUENCE_HEADER);
        assert_eq!(t[0].1, 2000);
    }

    #[test]
    fn звук_без_дыр_и_наложений() {
        let mut m = FlvMuxer::new(meta());
        let _ = m.start();
        // Блок с 1470 при ожидаемом 0 — дыра заполняется тишиной.
        let w = m.audio(1470, &vec![1u8; 1470 * 4]);
        assert_eq!(w.gap_samples, 1470);
        let tags = parse_tags(&w.bytes);
        assert_eq!(tags.len(), 2);
        assert_eq!(tags[0].1, 0);
        assert!(tags[0].2[1..].iter().all(|b| *b == 0));
        assert_eq!(tags[1].1, 33);
        assert_eq!(m.audio_next(), 2940);
        // Наложение: блок с 2000 при ожидаемом 2940 — первые 940 сэмплов отброшены.
        let w = m.audio(2000, &vec![2u8; 1470 * 4]);
        assert_eq!(w.overlap_samples, 940);
        let tags = parse_tags(&w.bytes);
        assert_eq!(tags[0].1, sample_ms(2940));
        assert_eq!(tags[0].2.len(), 1 + 530 * 4);
        assert_eq!(m.audio_next(), 3470);
    }
}
