//! Repeatable real core-interface benchmark. Fixtures and outputs must be disposable.
use audiolabel_core::{
    analysis, audio, audio_cache::AudioCache, config, database::Database, document,
    project::Project,
};
use std::{hint::black_box, path::Path, time::Instant};
fn measure<T>(name: &str, n: usize, mut run: impl FnMut() -> T) {
    println!("{}", serde_json::json!({"event":"begin","name":name}));
    let mut ms = Vec::new();
    for _ in 0..n {
        let start = Instant::now();
        black_box(run());
        ms.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    println!(
        "{}",
        serde_json::json!({"event":"result","name":name,"ms":ms})
    );
}
fn main() {
    let dir = std::env::args()
        .nth(1)
        .expect("disposable fixture directory required");
    let root = Path::new(&dir);
    assert!(
        root.join(".audiolabel-benchmark").is_file(),
        "refuse non-fixture directory"
    );
    if std::env::args().nth(2).as_deref() == Some("soak") {
        let mut cache = AudioCache::default();
        let names = ["mono600", "eight45", "thirtytwo15", "mono600b"];
        for block in 0..8 {
            measure(&format!("cache_churn_block_{block}"), 1, || {
                for i in 0..50 {
                    black_box(
                        cache
                            .open(&root.join(format!("{}.wav", names[i % 4])), 128, 2048)
                            .unwrap(),
                    );
                }
            });
        }
        cache.retain(|_| false);
        println!("{}", serde_json::json!({"event":"idle","seconds":3}));
        std::thread::sleep(std::time::Duration::from_secs(3));
        return;
    }
    let template: config::Template = serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap();
    let scratch = tempfile::tempdir_in(root).unwrap();
    let db = Database::open(&scratch.path().join("index.sqlite3")).unwrap();
    for size in [500, 5000] {
        measure(&format!("import_{size}"), 3, || {
            let mut p = Project::default();
            assert_eq!(
                p.import(
                    vec![root.join(format!("files-{size}")).display().to_string()],
                    &db
                )
                .unwrap()
                .len(),
                size
            );
        });
        let mut p = Project::default();
        p.import(
            vec![root.join(format!("files-{size}")).display().to_string()],
            &db,
        )
        .unwrap();
        measure(&format!("catalog_{size}"), 3, || {
            assert_eq!(p.catalog(&template).len(), size);
        });
    }
    for name in ["mono600", "eight45", "thirtytwo15"] {
        let path = root.join(format!("{name}.wav"));
        measure(&format!("decode_{name}"), 5, || {
            audio::load(&path, 128).unwrap()
        });
        let audio = audio::load(&path, 128).unwrap();
        measure(&format!("peaks_{name}"), 5, || audio.snapshot(2048));
        measure(&format!("wave_view_{name}"), 10, || {
            analysis::analyze(&audio, 1.0, 6.0, 1024, false, Some(4096)).unwrap()
        });
        measure(&format!("spectrum_{name}"), 10, || {
            analysis::analyze(&audio, 1.0, 6.0, 1024, true, Some(4096)).unwrap()
        });
        let value = analysis::analyze(&audio, 1.0, 6.0, 1024, true, Some(4096)).unwrap();
        measure(&format!("serialize_{name}"), 10, || {
            serde_json::to_vec(&value).unwrap()
        });
        drop(audio);
        let mut cache = AudioCache::default();
        cache.open(&path, 128, 2048).unwrap();
        measure(&format!("cached_open_{name}"), 100, || {
            cache.open(&path, 128, 2048).unwrap()
        });
    }
    for count in [100, 1000, 10000] {
        let audio = scratch.path().join(format!("labels-{count}.wav"));
        std::fs::copy(
            root.join(format!("labels-{count}.txt")),
            document::label_path(&audio),
        )
        .unwrap();
        measure(&format!("read_labels_{count}"), 5, || {
            document::read(&audio, &template).unwrap()
        });
        let mut doc = document::read(&audio, &template).unwrap();
        measure(&format!("save_labels_{count}"), 3, || {
            let mut rows = doc.rows.clone();
            rows.last_mut()
                .unwrap()
                .insert("wake_word".into(), format!("word-{}", doc.revision));
            doc = document::save(&audio, &template, &doc.revision, rows, 20000.0).unwrap();
        });
        let old = doc.revision.clone();
        std::fs::write(document::label_path(&audio), "external").unwrap();
        assert_eq!(
            document::save(&audio, &template, &old, doc.rows, 20000.0)
                .unwrap_err()
                .code,
            "InvalidDocument"
        );
    }
    let mut cache = AudioCache::default();
    let names = ["mono600", "eight45", "thirtytwo15", "mono600b"];
    measure("cache_churn_60", 1, || {
        for i in 0..60 {
            let (a, _) = cache
                .open(&root.join(format!("{}.wav", names[i % 4])), 128, 2048)
                .unwrap();
            assert!(a.decoded_bytes() <= 128 * 1024 * 1024);
        }
    });
    cache.retain(|_| false);
    measure("oversized_rejection", 100, || {
        assert!(cache.open(&root.join("oversized.wav"), 128, 2048).is_err())
    });
    println!("{}", serde_json::json!({"event":"idle","seconds":2}));
    std::thread::sleep(std::time::Duration::from_secs(2));
}
