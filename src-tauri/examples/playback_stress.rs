#[path = "../src/playback_buffer.rs"]
mod playback_buffer;
// Uses the real Player/CPAL output pipeline, muted, against disposable test audio.
#[path = "../src/playback.rs"]
mod playback;
use std::{
    hint::black_box,
    path::Path,
    time::{Duration, Instant},
};
fn main() {
    let root = std::env::args().nth(1).expect("fixture path required");
    let root = Path::new(&root);
    assert!(root.join(".audiolabel-benchmark").is_file());
    let player =
        playback::Player::new(std::sync::Arc::new(audiolabel_core::tasks::TaskPool::new()));
    player
        .configure(playback::Mix {
            muted: true,
            ..Default::default()
        })
        .unwrap();
    for name in ["mono600", "eight45", "thirtytwo15"] {
        let audio = audiolabel_core::audio::load(&root.join(format!("{name}.wav")), 128).unwrap();
        println!(
            "{}",
            serde_json::json!({"event":"begin","name":format!("playback_{name}")})
        );
        let start = Instant::now();
        player.play(audio, playback::FileLevel::default(), 0.0, 10.0, vec![]).unwrap();
        let ack_ms = start.elapsed().as_secs_f64() * 1000.0;
        let mut polls = 0;
        let mut position = 0.0;
        let mut channels = 0;
        while start.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(60));
            let status = player.status();
            assert!(status.error.is_none(), "{:?}", status.error);
            assert!(status.position >= position);
            position = status.position;
            channels = status.output_channels;
            polls += 1;
            black_box(status);
        }
        player.stop().unwrap();
        assert!(position > 4.0 && channels > 0, "device did not advance");
        println!(
            "{}",
            serde_json::json!({"event":"result","name":format!("playback_{name}"),"ms":[ack_ms],"polls":polls,"position":position,"outputChannels":channels})
        );
    }
    println!("{}", serde_json::json!({"event":"idle","seconds":3}));
    std::thread::sleep(Duration::from_secs(3));
}
