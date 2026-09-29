//! Bounded look-ahead. Only pool workers read files; the device callback tries a
//! queue lock and consumes resident blocks. Retirement/allocation stays off it.
use audiolabel_core::{
    audio::{AudioData, BLOCK_FRAMES},
    tasks::{Priority, TaskGroup, Ticket},
    Result,
};
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
};
pub struct Block {
    pub first: usize,
    pub audio: AudioData,
}
pub struct Buffer {
    pub blocks: Mutex<VecDeque<Block>>,
    pub consumed: AtomicUsize,
}
pub struct Feeder {
    audio: AudioData,
    pub buffer: Arc<Buffer>,
    group: TaskGroup,
    pending: Option<Ticket<Block>>,
    next: usize,
    end: usize,
}
impl Feeder {
    pub fn new(audio: AudioData, start: f64, end: f64, group: TaskGroup) -> Result<Self> {
        let first = (start * audio.sample_rate as f64).floor() as usize;
        let end = ((end * audio.sample_rate as f64).ceil() as usize).min(audio.frame_count());
        let mut feeder = Self {
            audio,
            group,
            pending: None,
            next: first,
            end,
            buffer: Arc::new(Buffer {
                blocks: Mutex::new(VecDeque::with_capacity(3)),
                consumed: AtomicUsize::new(first),
            }),
        };
        feeder.pump()?;
        Ok(feeder)
    }
    pub fn pump(&mut self) -> Result<()> {
        let consumed = self.buffer.consumed.load(Ordering::Relaxed);
        {
            let mut blocks = self.buffer.blocks.lock().unwrap();
            while blocks
                .front()
                .is_some_and(|b| b.first + BLOCK_FRAMES <= consumed)
            {
                blocks.pop_front();
            }
        }
        if let Some(ticket) = &mut self.pending {
            if let Some(result) = ticket.try_take()? {
                let block = result?;
                self.buffer.blocks.lock().unwrap().push_back(block);
                self.pending = None;
            }
        }
        if self.pending.is_none()
            && self.next < self.end
            && self.buffer.blocks.lock().unwrap().len() < 3
        {
            let first = self.next;
            let audio = self.audio.clone();
            self.pending = Some(self.group.spawn(0, Priority::Latency, move |ctx| {
                ctx.checkpoint()?;
                let block = audio.reader()?.read(first, BLOCK_FRAMES + 1)?;
                ctx.checkpoint()?;
                Ok(Block {
                    first,
                    audio: block,
                })
            })?);
            self.next += BLOCK_FRAMES;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use audiolabel_core::{audio, tasks::TaskPool};
    use std::time::{Duration, Instant};
    #[test]
    fn streaming_prefetch_keeps_overlap_bounds_and_releases_cancelled_jobs() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("stream.wav");
        let mut writer = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 1,
                sample_rate: 16000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for frame in 0..BLOCK_FRAMES * 6 {
            writer.write_sample((frame % 30000) as i16).unwrap();
        }
        writer.finalize().unwrap();
        let pool = TaskPool::new();
        let source = audio::load(&path, 0).unwrap();
        let mut feeder = Feeder::new(
            source.clone(),
            0.0,
            source.duration(),
            pool.latency_group().unwrap(),
        )
        .unwrap();
        for index in 0..5 {
            let first = index * BLOCK_FRAMES;
            feeder.buffer.consumed.store(first, Ordering::Relaxed);
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                feeder.pump().unwrap();
                let blocks = feeder.buffer.blocks.lock().unwrap();
                assert!(blocks.len() <= 3);
                if let Some(block) = blocks.iter().find(|b| b.first == first) {
                    assert_eq!(block.audio.samples[0], (first % 30000) as f32 / 32768.0);
                    assert_eq!(
                        block.audio.samples[BLOCK_FRAMES],
                        ((first + BLOCK_FRAMES) % 30000) as f32 / 32768.0
                    );
                    assert!(block.audio.decoded_bytes() <= (BLOCK_FRAMES + 1) as u64 * 4);
                    break;
                }
                assert!(Instant::now() < deadline);
                drop(blocks);
                std::thread::sleep(Duration::from_millis(1));
            }
        }
        drop(feeder);
        assert_eq!(pool.diagnostics().lanes, 0);
    }
}
