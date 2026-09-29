//! Current-default audit: disposable writes; optional real WAV directory is read-only.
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
    if std::env::args().nth(2).as_deref() == Some("pan") {
        let audio = audio::load(&root.join("mono600.wav"), 128).unwrap();
        let mut analyzer = analysis::Analyzer::new(audio);
        for (name, views) in [
            (
                "pan_first_pass",
                (0..20).map(|i| (i as f64 * 0.25, 5.0)).collect::<Vec<_>>(),
            ),
            (
                "pan_cached_pass",
                (0..20).map(|i| (i as f64 * 0.25, 5.0)).collect(),
            ),
            (
                "zoom",
                vec![
                    (0.0, 1.0),
                    (0.0, 5.0),
                    (0.0, 30.0),
                    (0.0, 60.0),
                    (0.0, 600.0),
                ],
            ),
        ] {
            println!("{}", serde_json::json!({"event":"begin","name":name}));
            let mut times = Vec::new();
            let mut work = Vec::new();
            for (start, length) in views {
                let now = Instant::now();
                let result = analyzer
                    .analyze(
                        analysis::AnalysisRequest {
                            start,
                            end: start + length,
                            pixels: 1024,
                            spectral: true,
                            window_size: 4096,
                            zero_padding: 2,
                        },
                        &|| Ok(()),
                    )
                    .unwrap();
                times.push(now.elapsed().as_secs_f64() * 1000.0);
                work.push(serde_json::json!({"start":start,"length":length,"work":result.work}));
                black_box(result);
            }
            println!(
                "{}",
                serde_json::json!({"event":"result","name":name,"ms":times,"views":work})
            );
        }
        return;
    }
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
    if let Some(real) = std::env::args().nth(2) {
        let mut files = Vec::new();
        measure("real_directory_import_catalog", 1, || {
            files = Project::default()
                .import_catalog(vec![real.clone()], &db, &template)
                .unwrap();
        });
        assert!(
            !files.is_empty(),
            "read-only directory contains no supported audio"
        );
        let mut cache = AudioCache::default();
        let mut index = 0;
        measure("real_short_open", 30.min(files.len()), || {
            let value = cache
                .open(Path::new(&files[index].path), 128, 1024)
                .unwrap();
            index += 1;
            value
        });
        let path = Path::new(&files[0].path);
        let audio = audio::load(path, 128).unwrap();
        measure("real_short_fft4096_pad2", 30, || {
            current_analysis(&audio, 0.0, audio.duration(), 768, true)
        });
        let mut analyzer = analysis::Analyzer::new(audio.clone());
        analyzer
            .analyze(
                analysis::AnalysisRequest {
                    start: 0.0,
                    end: audio.duration(),
                    pixels: 768,
                    spectral: true,
                    window_size: 4096,
                    zero_padding: 2,
                },
                &|| Ok(()),
            )
            .unwrap();
        measure("real_short_cached_spectrum", 30, || {
            analyzer
                .analyze(
                    analysis::AnalysisRequest {
                        start: 0.0,
                        end: audio.duration(),
                        pixels: 768,
                        spectral: true,
                        window_size: 4096,
                        zero_padding: 2,
                    },
                    &|| Ok(()),
                )
                .unwrap()
        });
    }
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
        measure(&format!("peaks_{name}"), 5, || {
            audio.snapshot(2048).unwrap()
        });
        measure(&format!("wave_view_{name}"), 10, || {
            current_analysis(&audio, 1.0, 6.0, 1024, false)
        });
        measure(&format!("spectrum_{name}"), 10, || {
            current_analysis(&audio, 1.0, 6.0, 1024, true)
        });
        println!(
            "{}",
            serde_json::json!({"event":"begin","name":format!("wire_encode_{name}")})
        );
        let mut ms = Vec::new();
        for _ in 0..10 {
            let value = current_analysis(&audio, 1.0, 6.0, 1024, true);
            let start = Instant::now();
            black_box(audiolabel_core::analysis_wire::encode(value).unwrap());
            ms.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        println!(
            "{}",
            serde_json::json!({"event":"result","name":format!("wire_encode_{name}"),"ms":ms})
        );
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
    println!("{}", serde_json::json!({"event":"idle","seconds":2}));
    std::thread::sleep(std::time::Duration::from_secs(2));
}

fn current_analysis(
    audio: &audio::AudioData,
    start: f64,
    end: f64,
    pixels: usize,
    spectral: bool,
) -> analysis::Analysis {
    analysis::Analyzer::new(audio.clone())
        .analyze(
            analysis::AnalysisRequest {
                start,
                end,
                pixels,
                spectral,
                window_size: 4096,
                zero_padding: 2,
            },
            &|| Ok(()),
        )
        .unwrap()
}
