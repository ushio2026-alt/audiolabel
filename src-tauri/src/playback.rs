use crate::playback_buffer::{Buffer, Feeder};
use audiolabel_core::{audio::AudioData, tasks::TaskPool, AppError, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use std::sync::{mpsc, Arc, Mutex};

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub playing: bool,
    pub position: f64,
    pub error: Option<String>,
    pub peak: f32,
    pub rms: f32,
    pub output_channels: usize,
    pub channel_peaks: [f32; 2],
    pub channel_rms: [f32; 2],
    #[serde(skip)]
    channel_energy: [f64; 2],
    #[serde(skip)]
    energy: f64,
    #[serde(skip)]
    sample_count: u64,
}

impl Status {
    fn record_levels(
        &mut self,
        channels: usize,
        channel_peaks: [f32; 2],
        channel_energy: [f64; 2],
        peak: f32,
        energy: f64,
        count: usize,
    ) {
        self.output_channels = channels;
        for i in 0..2 {
            self.channel_peaks[i] = self.channel_peaks[i].max(channel_peaks[i]);
            self.channel_energy[i] += channel_energy[i];
        }
        self.sample_count += count as u64;
        self.energy += energy;
        self.peak = self.peak.max(peak);
        self.channel_rms = self
            .channel_energy
            .map(|e| (e / (self.sample_count / channels as u64).max(1) as f64).sqrt() as f32);
        self.rms = (self.energy / self.sample_count.max(1) as f64).sqrt() as f32;
    }
    fn take_snapshot(&mut self) -> Self {
        let snapshot = self.clone();
        self.channel_peaks = [0.0; 2];
        self.channel_rms = [0.0; 2];
        self.channel_energy = [0.0; 2];
        self.peak = 0.0;
        self.rms = 0.0;
        self.energy = 0.0;
        self.sample_count = 0;
        snapshot
    }
}

/// Peak of the loudest source channel, from the exact overview of this open file.
#[derive(Clone, Copy, Default, Serialize)]
pub struct FileLevel {
    pub generation: u64,
    pub peak: f32,
}
impl FileLevel {
    pub fn from_snapshot(generation: u64, audio: &audiolabel_core::audio::AudioSnapshot) -> Self {
        let peak = audio.channel_peaks.iter().chain(std::iter::once(&audio.peaks))
            .flatten().flatten().fold(0.0_f32, |peak, sample| peak.max(sample.abs()));
        Self { generation, peak }
    }
}
#[derive(Clone, Copy)]
pub struct SelectionLevel {
    pub generation: u64,
    pub selection: [f64; 2],
    pub peak: f32,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mix {
    pub gain_db: f32,
    #[serde(default)]
    pub full_scale: bool,
    #[serde(default = "default_clip_protection")]
    pub protect_clipping: bool,
    #[serde(default)]
    pub selection_only: bool,
    #[serde(default)]
    pub selection: Option<[f64; 2]>,
    #[serde(default)]
    pub selection_generation: u64,
    #[serde(skip)]
    pub measured: Option<SelectionLevel>,
    pub pan: f32,
    pub speed: f64,
    pub muted: bool,
    #[serde(default)]
    pub muted_channels: u32,
    #[serde(default)]
    pub solo_channels: u32,
}
fn default_clip_protection() -> bool { true }
impl Default for Mix {
    fn default() -> Self {
        Self {
            gain_db: 0.0,
            full_scale: false,
            protect_clipping: default_clip_protection(),
            selection_only: false,
            selection: None,
            selection_generation: 0,
            measured: None,
            pan: 0.0,
            speed: 1.0,
            muted: false,
            muted_channels: 0,
            solo_channels: 0,
        }
    }
}
impl Mix {
    fn validate(self) -> Result<Self> {
        if !self.gain_db.is_finite()
            || !(-36.0..=60.0).contains(&self.gain_db)
            || self.selection.is_some_and(|[start, end]| !start.is_finite() || !end.is_finite() || start < 0.0 || end < start)
            || !self.pan.is_finite()
            || !(-1.0..=1.0).contains(&self.pan)
            || !self.speed.is_finite()
            || !(0.25..=2.0).contains(&self.speed)
        {
            return Err(AppError::new("InvalidPlayback", "监听参数超出范围"));
        }
        Ok(self)
    }
    fn amplitude(self, file: FileLevel) -> f64 {
        let requested = 10_f64.powf(f64::from(self.gain_db) / 20.0);
        let peak = if self.selection_only {
            let matched = self.measured.filter(|m| m.generation == file.generation
                && m.generation == self.selection_generation && Some(m.selection) == self.selection);
            match matched {
                Some(m) => m.peak,
                None if self.full_scale || self.protect_clipping => return 1.0,
                None => return requested,
            }
        } else { file.peak };
        if peak == 0.0 { return if self.full_scale { 1.0 } else { requested }; }
        let normalization = 1.0 / f64::from(peak);
        if self.full_scale { normalization }
        else if self.protect_clipping { requested.min(normalization) }
        else { requested }
    }
    // Frames are in the source time base even when playing at a different speed.
    fn gain_frames(self, file: FileLevel, rate: u32) -> std::ops::Range<f64> {
        if !self.selection_only { return 0.0..f64::INFINITY; }
        if self.selection_generation != file.generation { return 0.0..0.0; }
        let [start, end] = self.selection.unwrap_or([0.0; 2]);
        start * f64::from(rate)..end * f64::from(rate)
    }
    fn balance(self, channel: usize, channels: usize) -> f32 {
        if self.muted {
            return 0.0;
        }
        if channels < 2 {
            1.0
        } else if channel % 2 == 0 {
            1.0 - self.pan.max(0.0)
        } else {
            1.0 + self.pan.min(0.0)
        }
    }
}
#[derive(Clone, Default)]
struct OutputDevices {
    host_id: Option<cpal::HostId>,
    generation: u64,
    available: Vec<(String, cpal::Device)>,
    selected: Option<(String, cpal::Device)>,
}
impl OutputDevices {
    fn host(&self) -> Result<cpal::Host> {
        match self.host_id {
            Some(id) => cpal::host_from_id(id).map_err(|_| AppError::new("Playback", "音频主机不可用")),
            None => Ok(cpal::default_host()),
        }
    }

    fn output(&self) -> Option<cpal::Device> {
        self.selected.as_ref().map(|(_, d)| d.clone())
            .or_else(|| self.host().ok()?.default_output_device())
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceList {
    pub hosts: Vec<&'static str>,
    pub selected_host: &'static str,
    pub devices: Vec<DeviceInfo>,
    pub selected: Option<String>,
}
#[derive(Serialize)]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
}
#[derive(Clone, Copy, Default)]
struct SourceMix {
    muted: u32,
    solo: u32,
}
fn source_sample(audio: &AudioData, index: usize, selected: u32, mix: SourceMix) -> f32 {
    let active = selected & !mix.muted & if mix.solo != 0 { mix.solo } else { u32::MAX };
    if audio.source_samples.is_empty() {
        return if active & 1 != 0 {
            audio.samples.get(index).copied().unwrap_or(0.0)
        } else {
            0.0
        };
    }
    let mut value = 0.0;
    let mut count = 0;
    for (i, samples) in audio.source_samples.iter().enumerate() {
        if active & (1 << i) != 0 {
            value += samples.get(index).copied().unwrap_or(0.0);
            count += 1;
        }
    }
    if count == 0 {
        0.0
    } else {
        value / count as f32
    }
}
fn source_mask(channels: &[usize], total: usize) -> Result<u32> {
    if channels.len() > 32 || channels.iter().any(|&i| i >= total) {
        return Err(AppError::new("InvalidChannels", "通道选择无效"));
    }
    Ok(channels.iter().fold(0, |mask, &i| mask | (1_u32 << i)))
}
enum Command {
    Play(AudioData, FileLevel, f64, f64, u32, mpsc::SyncSender<Result<()>>),
    Stop,
}
pub struct Player {
    sender: mpsc::Sender<Command>,
    status: Arc<Mutex<Status>>,
    mix: Arc<Mutex<Mix>>,
    devices: Arc<Mutex<OutputDevices>>,
}
impl Player {
    pub fn new(pool: Arc<TaskPool>) -> Self {
        let (sender, receiver) = mpsc::channel();
        let status = Arc::new(Mutex::new(Status::default()));
        let output = status.clone();
        let mix = Arc::new(Mutex::new(Mix::default()));
        let controls = mix.clone();
        let devices = Arc::new(Mutex::new(OutputDevices::default()));
        let outputs = devices.clone();
        let group = pool.latency_group().expect("playback task group");
        std::thread::spawn(move || {
            let mut stream = None;
            let mut feeder: Option<Feeder> = None;
            let _pool = pool;
            loop {
                if let Some(active) = &mut feeder {
                    if let Err(error) = active.pump() {
                        stream.take();
                        feeder.take();
                        let mut state = output.lock().unwrap();
                        state.playing = false;
                        state.error = Some(error.message);
                    }
                }
                if feeder.is_some() && !output.lock().unwrap().playing {
                    stream.take();
                    feeder.take();
                }
                // No periodic wake-ups while idle or playing resident audio.
                let received = if feeder.is_some() {
                    receiver.recv_timeout(std::time::Duration::from_millis(5))
                } else {
                    receiver
                        .recv()
                        .map_err(|_| mpsc::RecvTimeoutError::Disconnected)
                };
                let command = match received {
                    Ok(command) => command,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                };
                stream.take();
                feeder.take();
                *output.lock().unwrap() = Status::default();
                if let Command::Play(audio, level, start, end, selected, ready) = command {
                    if audio.stream.is_some() {
                        match Feeder::new(audio.clone(), start, end, group.clone()) {
                            Ok(value) => feeder = Some(value),
                            Err(error) => {
                                let _ = ready.send(Err(error));
                                continue;
                            }
                        }
                    }
                    match start_stream(
                        audio, level,
                        start,
                        end,
                        selected,
                        output.clone(),
                        controls.clone(),
                        feeder.as_ref().map(|f| f.buffer.clone()),
                        outputs.lock().unwrap().output(),
                    ) {
                        Ok(next) => {
                            stream = Some(next);
                            let _ = ready.send(Ok(()));
                        }
                        Err(_) => {
                            feeder.take();
                            let message = "音频设备不可用或输出格式不支持";
                            *output.lock().unwrap() = Status {
                                playing: false,
                                position: start,
                                error: Some(message.into()),
                                ..Status::default()
                            };
                            let _ = ready.send(Err(AppError::new("Playback", message)));
                            tracing::warn!(event = "playback.failed", "Audio device failed");
                        }
                    }
                }
            }
        });
        Self {
            sender,
            status,
            mix,
            devices,
        }
    }
    pub fn play(&self, audio: AudioData, level: FileLevel, start: f64, end: f64, channels: Vec<usize>) -> Result<()> {
        if !start.is_finite()
            || !end.is_finite()
            || start < 0.0
            || end <= start
            || end > audio.duration() + 1e-9
        {
            return Err(AppError::new("InvalidRange", "播放范围无效"));
        }
        let selected = if channels.is_empty() {
            u32::MAX
        } else {
            source_mask(&channels, audio.channels as usize)?
        };
        let (ready, result) = mpsc::sync_channel(1);
        self.sender
            .send(Command::Play(audio, level, start, end, selected, ready))
            .map_err(|_| AppError::new("Playback", "播放线程不可用"))?;
        // A queued command is not a started device. Resolve only after stream.play().
        match result.recv_timeout(std::time::Duration::from_secs(5)) {
            Ok(result) => result,
            Err(_) => {
                let _ = self.stop();
                Err(AppError::new("Playback", "音频设备启动超时，请重试"))
            }
        }
    }

    pub fn list_devices(&self, rescan: bool, requested_host: Option<&str>) -> Result<DeviceList> {
        let mut state = self.devices.lock().unwrap();
        let hosts = cpal::available_hosts();
        let current = state.host_id.unwrap_or_else(|| cpal::default_host().id());
        let host = match requested_host {
            Some(name) => *hosts.iter().find(|id| id.name() == name)
                .ok_or_else(|| AppError::new("Playback", "音频主机不可用"))?,
            None => current,
        };
        let switching = current != host;
        if switching || rescan || state.available.is_empty() {
            let devices = cpal::host_from_id(host)
                .map_err(|_| AppError::new("Playback", "音频主机不可用"))?
                .output_devices()
                .map_err(|_| AppError::new("Playback", "无法扫描音频设备"))?
                .collect::<Vec<_>>();
            state.generation += 1;
            let generation = state.generation;
            let available: Vec<_> = devices
                .into_iter()
                .enumerate()
                .map(|(i, d)| (format!("{generation}:{i}"), d))
                .collect();
            if switching {
                self.stop()?;
                state.selected = None;
            } else if let Some((_, selected)) = &state.selected {
                let name = selected.name().ok();
                let matches: Vec<_> = available
                    .iter()
                    .filter(|(_, d)| name.is_some() && d.name().ok() == name)
                    .cloned()
                    .collect();
                if matches.len() == 1 {
                    state.selected = Some(matches[0].clone());
                }
            }
            state.host_id = Some(host);
            state.available = available;
        }
        Ok(DeviceList {
            hosts: hosts.into_iter().map(|id| id.name()).collect(),
            selected_host: host.name(),
            devices: state
                .available
                .iter()
                .map(|(id, d)| DeviceInfo {
                    id: id.clone(),
                    name: d.name().unwrap_or_else(|_| "Unknown device".into()),
                })
                .collect(),
            selected: state.selected.as_ref().map(|(id, _)| id.clone()),
        })
    }
    pub fn select_device(&self, id: Option<String>) -> Result<()> {
        let mut state = self.devices.lock().unwrap();
        let candidate = if let Some(id) = id {
            Some(
                state
                    .available
                    .iter()
                    .find(|(key, _)| *key == id)
                    .cloned()
                    .ok_or_else(|| AppError::new("StaleDevice", "设备列表已变化，请重新扫描"))?,
            )
        } else {
            None
        };
        let device = candidate
            .as_ref()
            .map(|(_, d)| d.clone())
            .or_else(|| state.host().ok()?.default_output_device())
            .ok_or_else(|| AppError::new("Playback", "没有可用的播放设备"))?;
        let format = device
            .default_output_config()
            .map_err(|_| AppError::new("Playback", "音频设备不可用或输出格式不支持"))?
            .sample_format();
        if !matches!(
            format,
            cpal::SampleFormat::F32 | cpal::SampleFormat::I16 | cpal::SampleFormat::U16
        ) {
            return Err(AppError::new("Playback", "音频设备不可用或输出格式不支持"));
        }
        self.stop()?;
        state.selected = candidate;
        Ok(())
    }
    pub fn stop(&self) -> Result<()> {
        self.sender
            .send(Command::Stop)
            .map_err(|_| AppError::new("Playback", "播放线程不可用"))
    }
    pub fn configure(&self, mix: Mix) -> Result<()> {
        let value = mix.validate()?;
        let mut current = self.mix.lock().map_err(|_| AppError::new("Playback", "监听状态不可用"))?;
        *current = Mix { measured: current.measured, ..value };
        Ok(())
    }
    pub fn set_selection_level(&self, level: Option<SelectionLevel>, check: &dyn Fn() -> Result<()>) -> Result<()> {
        let mut mix = self.mix.lock().map_err(|_| AppError::new("Playback", "监听状态不可用"))?;
        check()?;
        mix.measured = level;
        Ok(())
    }
    pub fn status(&self) -> Status {
        self.status.lock().unwrap().take_snapshot()
    }
}
fn start_stream(
    audio: AudioData,
    level: FileLevel,
    start: f64,
    end: f64,
    selected: u32,
    status: Arc<Mutex<Status>>,
    mix: Arc<Mutex<Mix>>,
    buffer: Option<Arc<Buffer>>,
    device: Option<cpal::Device>,
) -> std::result::Result<cpal::Stream, Box<dyn std::error::Error>> {
    let device = device.ok_or("No output device")?;
    let supported = device.default_output_config()?;
    let config: cpal::StreamConfig = supported.clone().into();
    *status.lock().unwrap() = Status {
        playing: true,
        position: start,
        error: None,
        ..Status::default()
    };
    let stream = match supported.sample_format() {
        cpal::SampleFormat::F32 => build::<f32>(
            &device, &config, audio, level, start, end, selected, status, mix, buffer,
        )?,
        cpal::SampleFormat::I16 => build::<i16>(
            &device, &config, audio, level, start, end, selected, status, mix, buffer,
        )?,
        cpal::SampleFormat::U16 => build::<u16>(
            &device, &config, audio, level, start, end, selected, status, mix, buffer,
        )?,
        _ => return Err("Unsupported output format".into()),
    };
    stream.play()?;
    Ok(stream)
}
fn build<T: cpal::SizedSample + cpal::FromSample<f32>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    audio: AudioData,
    level: FileLevel,
    start: f64,
    end: f64,
    selected: u32,
    status: Arc<Mutex<Status>>,
    mix: Arc<Mutex<Mix>>,
    buffer: Option<Arc<Buffer>>,
) -> std::result::Result<cpal::Stream, cpal::BuildStreamError> {
    let mut cursor = (start * audio.sample_rate as f64).floor();
    let stop = (end * audio.sample_rate as f64)
        .floor()
        .min(audio.frame_count() as f64);
    let step = audio.sample_rate as f64 / config.sample_rate.0 as f64;
    let channels = config.channels as usize;
    let failed = status.clone();
    let mut current_mix = Mix::default();
    device.build_output_stream(
        config,
        move |data: &mut [T], _| {
            if let Ok(value) = mix.try_lock() {
                current_mix = *value;
            }
            let current_sources = SourceMix {
                muted: current_mix.muted_channels,
                solo: current_mix.solo_channels,
            };
            let mut peak = 0.0_f32;
            let mut energy = 0.0_f64;
            let count = data.len();
            let mut channel_peaks = [0.0_f32; 2];
            let mut channel_energy = [0.0_f64; 2];
            let amplitude = current_mix.amplitude(level);
            let range = current_mix.gain_frames(level, audio.sample_rate);
            let blocks = buffer.as_ref().and_then(|b| b.blocks.try_lock().ok());
            for frame in data.chunks_mut(channels) {
                let sample = if cursor < stop {
                    let i = cursor as usize;
                    let resident = if buffer.is_some() {
                        blocks
                            .as_ref()
                            .and_then(|blocks| {
                                blocks.iter().find(|b| {
                                    i >= b.first
                                        && i < b.first + audiolabel_core::audio::BLOCK_FRAMES
                                })
                            })
                            .map(|b| (&b.audio, i - b.first))
                    } else {
                        Some((&audio, i))
                    };
                    let Some((resident, index)) = resident else {
                        // An underrun emits silence without skipping source frames.
                        for out in frame {
                            *out = T::from_sample(0.0);
                        }
                        continue;
                    };
                    let a = source_sample(resident, index, selected, current_sources);
                    let b = source_sample(
                        resident,
                        (index + 1).min(resident.samples.len() - 1),
                        selected,
                        current_sources,
                    );
                    let next = if index + 1 < resident.samples.len() { i + 1 } else { i };
                    let gain_at = |index: usize| if range.contains(&(index as f64)) { amplitude } else { 1.0 };
                    let a = f64::from(a) * gain_at(i);
                    let b = f64::from(b) * gain_at(next);
                    let sample = a + (b - a) * (cursor - i as f64);
                    cursor += step * current_mix.speed;
                    sample
                } else {
                    0.0
                };
                for (channel, out) in frame.iter_mut().enumerate() {
                    let value = (sample * f64::from(current_mix.balance(channel, channels))).clamp(-1.0, 1.0) as f32;
                    peak = peak.max(value.abs());
                    energy += f64::from(value).powi(2);
                    if channel < 2 {
                        channel_peaks[channel] = channel_peaks[channel].max(value.abs());
                        channel_energy[channel] += f64::from(value).powi(2);
                    }
                    *out = T::from_sample(value);
                }
            }
            if let Some(buffer) = &buffer {
                buffer.consumed.store(cursor as usize, Ordering::Relaxed);
            }
            drop(blocks);
            // Never block the device callback on a UI status read.
            if let Ok(mut state) = status.try_lock() {
                state.position = cursor.min(stop) / audio.sample_rate as f64;
                state.playing = cursor < stop;
                state.record_levels(channels, channel_peaks, channel_energy, peak, energy, count);
            }
        },
        move |_| {
            if let Ok(mut state) = failed.try_lock() {
                state.playing = false;
                state.error = Some("音频设备已断开".into());
            }
        },
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gain_preserves_dynamics_and_limits_only_the_selected_source_frames() {
        let file = FileLevel { generation: 2, peak: 0.25 };
        let mut mix = Mix { gain_db: 24.0, selection_only: true, selection: Some([0.1, 0.2]), selection_generation: 2, ..Mix::default() };
        assert_eq!(mix.amplitude(file), 1.0);
        mix.measured = Some(SelectionLevel { generation: 2, selection: [0.1, 0.2], peak: 0.125 });
        assert_eq!(mix.amplitude(file), 8.0);
        let frames = mix.gain_frames(file, 100);
        assert!(!frames.contains(&9.9) && frames.contains(&10.0) && !frames.contains(&20.0));
        assert!(mix.gain_frames(FileLevel { generation: 3, ..file }, 100).is_empty());
        mix.protect_clipping = false;
        assert!(mix.amplitude(file) > 15.0);
        mix.full_scale = true;
        mix.gain_db = -36.0;
        assert_eq!(mix.amplitude(file), 8.0);
        assert_eq!(mix.amplitude(FileLevel { generation: 3, ..file }), 1.0);
        mix.selection = Some([0.2, 0.3]);
        assert_eq!(mix.amplitude(file), 1.0);
        mix.selection_only = false;
        assert_eq!(mix.amplitude(file), 4.0);
        assert_eq!(mix.amplitude(FileLevel { peak: 0.0, ..file }), 1.0);
        mix.selection_only = true;
        mix.selection = None;
        assert!(mix.gain_frames(file, 100).is_empty());
    }
    #[test]
    fn source_selection_solo_and_mute_apply_to_real_mix_samples() {
        let audio = AudioData {
            samples: Arc::new(vec![0.45]),
            source_samples: (1..=8).map(|i| Arc::new(vec![i as f32 / 10.0])).collect(),
            source: None,
            stream: None,
            sample_rate: 16000,
            channels: 8,
        };
        assert!((source_sample(&audio, 0, u32::MAX, SourceMix::default()) - 0.45).abs() < 1e-6);
        assert!((source_sample(&audio, 0, 1 << 7, SourceMix::default()) - 0.8).abs() < 1e-6);
        assert!((source_sample(&audio, 0, 3, SourceMix::default()) - 0.15).abs() < 1e-6);
        assert_eq!(
            source_sample(&audio, 0, u32::MAX, SourceMix { solo: 2, muted: 0 }),
            0.2
        );
        assert_eq!(
            source_sample(&audio, 0, u32::MAX, SourceMix { solo: 2, muted: 2 }),
            0.0
        );
        assert_eq!(
            source_sample(&audio, 0, 1, SourceMix { solo: 2, muted: 0 }),
            0.0
        );
        assert!(source_mask(&[8], 8).is_err());
        assert_eq!(source_mask(&[31], 32).unwrap(), 1 << 31);
    }
    #[test]
    fn unknown_host_keeps_the_current_output() {
        let player = Player::new(Arc::new(TaskPool::new()));
        let result = player.list_devices(false, Some("unavailable-test-host"));
        assert!(matches!(result, Err(error) if error.message == "音频主机不可用"));
        let state = player.devices.lock().unwrap();
        assert!(state.host_id.is_none());
        assert_eq!(state.generation, 0);
    }
    #[test]
    fn stale_output_choice_keeps_previous_selection() {
        let player = Player::new(Arc::new(TaskPool::new()));
        assert_eq!(
            player
                .select_device(Some("missing".into()))
                .unwrap_err()
                .code,
            "StaleDevice"
        );
        assert!(player.devices.lock().unwrap().selected.is_none());
    }
    #[test]
    fn meters_preserve_a_short_sound_between_ui_polls() {
        let (sender, _receiver) = mpsc::channel();
        let status = Arc::new(Mutex::new(Status::default()));
        let player = Player {
            sender,
            status: status.clone(),
            mix: Arc::new(Mutex::new(Mix::default())),
            devices: Arc::new(Mutex::new(OutputDevices::default())),
        };
        // Two actual callback publications before the UI polls: sound, then silence.
        status
            .lock()
            .unwrap()
            .record_levels(2, [0.5, 0.25], [4.0, 1.0], 0.5, 5.0, 32);
        status
            .lock()
            .unwrap()
            .record_levels(2, [0.0, 0.0], [0.0, 0.0], 0.0, 0.0, 32);
        let snapshot = player.status();
        assert_eq!(snapshot.channel_peaks, [0.5, 0.25]);
        assert!((snapshot.channel_rms[0] - (4.0_f32 / 32.0).sqrt()).abs() < 1e-6);
        // A later silent interval clears naturally and cannot retain an old peak forever.
        status
            .lock()
            .unwrap()
            .record_levels(2, [0.0, 0.0], [0.0, 0.0], 0.0, 0.0, 32);
        assert_eq!(player.status().channel_peaks, [0.0, 0.0]);
    }
    #[test]
    fn mix_bounds_and_muting_are_owned_by_player() {
        let mut mix = Mix::default();
        mix.gain_db = f32::NAN;
        assert!(mix.validate().is_err());
        mix = Mix::default();
        mix.pan = 1.0;
        assert_eq!(mix.balance(0, 2), 0.0);
        assert_eq!(mix.balance(1, 2), 1.0);
        mix.muted = true;
        assert_eq!(mix.balance(1, 2), 0.0);
        mix.speed = 0.0;
        assert!(mix.validate().is_err());
    }
    #[test]
    fn play_waits_for_device_acknowledgment_and_propagates_failure() {
        let (sender, receiver) = mpsc::channel();
        let player = Player {
            sender,
            status: Arc::new(Mutex::new(Status::default())),
            mix: Arc::new(Mutex::new(Mix::default())),
            devices: Arc::new(Mutex::new(OutputDevices::default())),
        };
        let audio = AudioData {
            samples: Arc::new(vec![0.0; 16000]),
            source_samples: Vec::new(),
            source: None,
            stream: None,
            sample_rate: 16000,
            channels: 1,
        };
        let worker = std::thread::spawn(move || player.play(audio, FileLevel::default(), 0.0, 1.0, vec![]));
        let Command::Play(_, _, _, _, _, ready) = receiver.recv().unwrap() else {
            panic!("expected play");
        };
        assert!(!worker.is_finished());
        ready
            .send(Err(AppError::new("Playback", "test device unavailable")))
            .unwrap();
        assert_eq!(worker.join().unwrap().unwrap_err().code, "Playback");
    }
}
