//! Muted real-device validation: forced streaming, cross-block playback, seek and cancellation.
#[path = "../src/playback.rs"]
mod playback;
#[path = "../src/playback_buffer.rs"]
mod playback_buffer;
use audiolabel_core::{
    audio,
    tasks::{Priority, TaskPool},
};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
fn main() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tone.wav");
    let mut writer = hound::WavWriter::create(
        &path,
        hound::WavSpec {
            channels: 2,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        },
    )
    .unwrap();
    for frame in 0..48000 * 12 {
        for channel in 0..2 {
            writer
                .write_sample(
                    ((frame as f32 * (440 + channel * 220) as f32 * std::f32::consts::TAU
                        / 48000.0)
                        .sin()
                        * 8000.0) as i16,
                )
                .unwrap();
        }
    }
    writer.finalize().unwrap();
    let source = audio::load(&path, 0).unwrap();
    let pool = Arc::new(TaskPool::new());
    let player = playback::Player::new(pool.clone());
    player
        .configure(playback::Mix {
            muted: true,
            speed: 2.0,
            ..Default::default()
        })
        .unwrap();
    let busy = pool.group(2).unwrap();
    let _load = busy
        .spawn(0, Priority::Background, |ctx| {
            for _ in 0..400 {
                ctx.checkpoint()?;
                std::thread::sleep(Duration::from_millis(10));
            }
            Ok(())
        })
        .unwrap();
    for start in [0.0, 8.0, 1.5] {
        let now = Instant::now();
        player
            .play(source.clone(), playback::FileLevel::default(), start, start + 3.0, vec![])
            .unwrap();
        let ack = now.elapsed().as_secs_f64() * 1000.0;
        let mut position = start;
        loop {
            std::thread::sleep(Duration::from_millis(20));
            let state = player.status();
            assert!(state.error.is_none(), "{:?}", state.error);
            assert!(state.position >= position);
            position = state.position;
            if !state.playing {
                assert!((position - (start + 3.0)).abs() < 0.001);
                break;
            }
            assert!(
                now.elapsed() < Duration::from_secs(4),
                "streaming underrun did not recover"
            );
        }
        println!(
            "start={start} end={position} speed=2 ack_ms={ack:.2} elapsed_ms={:.2}",
            now.elapsed().as_secs_f64() * 1000.0
        );
        player.stop().unwrap();
    }
    for _ in 0..12 {
        player.play(source.clone(), playback::FileLevel::default(), 0.0, 3.0, vec![]).unwrap();
        player.stop().unwrap();
    }
    std::thread::sleep(Duration::from_millis(100));
    assert!(!player.status().playing);
    println!("rapid_start_stop=12 diagnostics={:?}", pool.diagnostics());
}
