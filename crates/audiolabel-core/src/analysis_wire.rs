//! Bounded native response: ALS1 + little-endian JSON length + metadata + raw u8 spectra.
//! Samples remain in native storage; only display magnitudes cross IPC.
use crate::{analysis::Analysis, Result};
pub fn encode(mut analysis: Analysis) -> Result<Vec<u8>> {
    fn take(value: &mut Analysis, chunks: &mut Vec<Vec<u8>>) {
        if let Some(spectrum) = &mut value.spectrum {
            chunks.push(std::mem::take(&mut spectrum.magnitudes));
        }
        for child in &mut value.channel_analyses {
            take(child, chunks);
        }
    }
    let mut chunks = Vec::new();
    take(&mut analysis, &mut chunks);
    let header = serde_json::to_vec(&analysis)?;
    let mut packet =
        Vec::with_capacity(8 + header.len() + chunks.iter().map(Vec::len).sum::<usize>());
    packet.extend_from_slice(b"ALS1");
    packet.extend_from_slice(&(header.len() as u32).to_le_bytes());
    packet.extend_from_slice(&header);
    for chunk in chunks {
        packet.extend_from_slice(&chunk);
    }
    Ok(packet)
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        analysis::{AnalysisRequest, Analyzer},
        audio::AudioData,
    };
    use std::sync::Arc;
    #[test]
    fn transports_exact_spectrum_bytes_with_small_metadata() {
        let audio = AudioData {
            samples: Arc::new(vec![0.0; 16000]),
            source_samples: vec![],
            source: None,
            stream: None,
            sample_rate: 16000,
            channels: 1,
        };
        let mut analyzer = Analyzer::new(audio);
        let result = analyzer
            .analyze(
                AnalysisRequest {
                    start: 0.0,
                    end: 1.0,
                    pixels: 1024,
                    spectral: true,
                    window_size: 4096,
                    zero_padding: 2,
                },
                &|| Ok(()),
            )
            .unwrap();
        let expected = result.spectrum.as_ref().unwrap().magnitudes.clone();
        let packet = encode(result).unwrap();
        assert_eq!(&packet[..4], b"ALS1");
        let length = u32::from_le_bytes(packet[4..8].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&packet[8..8 + length]).unwrap();
        assert_eq!(header["spectrum"]["magnitudes"], serde_json::json!([]));
        assert_eq!(&packet[8 + length..], expected);
        assert!(length < 40_000);
    }
}
