//! Exact waveform extrema backed by bounded, sample-aligned summaries.
//! Complete 256-frame cells are reused; partial edges are always read exactly.
use crate::{
    audio::{FrameReader, BLOCK_FRAMES},
    Result,
};
use std::collections::{BTreeMap, VecDeque};
const CELL: usize = 256;
const BUDGET: usize = 16 * 1024 * 1024;
pub(crate) struct PeakCache {
    cells: BTreeMap<usize, Vec<[f32; 2]>>,
    order: VecDeque<usize>,
    budget: usize,
    cell_bytes: usize,
}
impl Default for PeakCache {
    fn default() -> Self { Self { cells: BTreeMap::new(), order: VecDeque::new(), budget: BUDGET, cell_bytes: 0 } }
}
impl PeakCache {
    pub fn cached_bytes(&self) -> usize { self.cells.len() * self.cell_bytes }
    pub fn set_budget(&mut self, bytes: usize) {
        self.budget = bytes;
        while self.cached_bytes() > bytes {
            if let Some(old) = self.order.pop_front() { self.cells.remove(&old); } else { break; }
        }
    }
    pub fn peaks(
        &mut self,
        reader: &mut FrameReader<'_>,
        range: std::ops::Range<usize>,
        width: usize,
        frames: usize,
        tracks: usize,
        check: &dyn Fn() -> Result<()>,
    ) -> Result<Vec<Vec<[f32; 2]>>> {
        let first = range.start;
        let last = range.end;
        let width = width.min(last - first);
        // No output bin can contain a complete cached cell. A single sequential
        // pass gives the same sample-aligned extrema without a read per bin.
        if width > 0 && (last - first).div_ceil(width) < CELL && width <= 8192 {
            return reader.peaks(first, last, width, check);
        }
        let mut output = vec![vec![[f32::INFINITY, f32::NEG_INFINITY]; width]; tracks];
        self.cell_bytes = tracks * 8 + 96;
        let capacity = (self.budget / self.cell_bytes).max(BLOCK_FRAMES / CELL);
        for (bin, (start, end)) in (0..width)
            .map(|bin| {
                (
                    first + bin * (last - first) / width,
                    first + (bin + 1) * (last - first) / width,
                )
            })
            .enumerate()
        {
            check()?;
            let full_start = start.div_ceil(CELL) * CELL;
            let full_end = end / CELL * CELL;
            let mut merge = |values: &[[f32; 2]]| {
                for (track, value) in values.iter().enumerate() {
                    output[track][bin][0] = output[track][bin][0].min(value[0]);
                    output[track][bin][1] = output[track][bin][1].max(value[1]);
                }
            };
            // A short bin has no complete cell and is read just once.
            if full_start >= full_end {
                let values = reader.peaks(start, end, 1, check)?;
                merge(&values.iter().map(|track| track[0]).collect::<Vec<_>>());
                continue;
            }
            for (a, b) in [(start, full_start), (full_end, end)] {
                if a < b {
                    let values = reader.peaks(a, b, 1, check)?;
                    merge(&values.iter().map(|track| track[0]).collect::<Vec<_>>());
                }
            }
            for cell in full_start / CELL..full_end / CELL {
                if cell % (BLOCK_FRAMES / CELL) == 0 { check()?; }
                if !self.cells.contains_key(&cell) {
                    // Sequential prefetch amortizes file decoding without scanning the whole view.
                    let stop = (cell + BLOCK_FRAMES / CELL).min(frames / CELL);
                    let values = reader.peaks(cell * CELL, stop * CELL, stop - cell, check)?;
                    for index in cell..stop {
                        if self.cells.contains_key(&index) {
                            continue;
                        }
                        while self.cells.len() >= capacity {
                            if let Some(old) = self.order.pop_front() {
                                self.cells.remove(&old);
                            }
                        }
                        self.cells.insert(
                            index,
                            values.iter().map(|track| track[index - cell]).collect(),
                        );
                        self.order.push_back(index);
                    }
                }
                merge(&self.cells[&cell]);
            }
        }
        Ok(output)
    }
}
