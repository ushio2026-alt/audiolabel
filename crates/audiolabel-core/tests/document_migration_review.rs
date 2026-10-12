use audiolabel_core::{config, document};
use std::path::Path;

fn rename(path: &str, input: &[u8]) -> audiolabel_core::Result<Vec<u8>> {
    let template =
        config::parse_template(&serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap()).unwrap();
    document::rename_payload(
        Path::new(path),
        &template,
        input,
        &[("wake_word".into(), "word".into())],
    )
}

#[test]
fn migration_preserves_unknown_json_metadata_number_tokens_exactly() {
    let input = br#"{"fields":["start_sec","end_sec","wake_word","unknown"],"rows":[{"start_sec":"0.0000001","end_sec":"1","wake_word":"","unknown":"kept"}],"metadata":{"integer":18446744073709551617,"decimal":1.23456789012345678901234567890,"exponent":1e+003,"escaped":"\u0061"}}"#;
    let output = String::from_utf8(rename("labels.json", input).unwrap()).unwrap();
    assert!(output.contains(r#""metadata":{"integer":18446744073709551617,"decimal":1.23456789012345678901234567890,"exponent":1e+003,"escaped":"\u0061"}"#), "{output}");
    let actual: serde_json::Value = serde_json::from_str(&output).unwrap();
    assert_eq!(actual["rows"][0]["word"], "");
    assert_eq!(actual["rows"][0]["unknown"], "kept");
    assert_eq!(actual["rows"][0]["start_sec"], "0.0000001");
}

#[test]
fn migration_rejects_header_amplification_before_unbounded_row_expansion() {
    let long_header = "x".repeat(128 * 1024);
    let input = format!(
        "start_sec\tend_sec\twake_word\t{long_header}\n{}",
        "0\t1\t\t\n".repeat(600)
    );
    assert!(input.len() < 140 * 1024);
    let error = rename("labels.tsv", input.as_bytes())
        .err()
        .expect("expanded headers must be bounded");
    assert_eq!(error.code, "DocumentLimit");
}

#[test]
fn reasonable_long_unknown_headers_and_values_remain_lossless() {
    let long_header = "x".repeat(4096);
    let input = format!("start_sec\tend_sec\twake_word\t{long_header}\n0\t1\t\tvalue\n");
    let output = rename("labels.tsv", input.as_bytes()).unwrap();
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(b'\t')
        .from_reader(output.as_slice());
    assert_eq!(reader.headers().unwrap().get(3), Some(long_header.as_str()));
    assert_eq!(reader.headers().unwrap().get(2), Some("word"));
    let row = reader.records().next().unwrap().unwrap();
    assert_eq!(row.get(2), Some(""));
    assert_eq!(row.get(3), Some("value"));
}
