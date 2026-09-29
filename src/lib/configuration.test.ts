import { expect, it } from 'vitest';
import validate from './generated/config-validator.js';
import defaults from '../../config/defaults.json';
it('validates defaults and rejects unknown configuration without runtime compilation', () => {
  expect(validate(defaults)).toBe(true);
  expect(validate({ ...defaults, apiKey: 'not-allowed' })).toBe(false);
  expect(validate({ ...defaults, audio: { maxDecodedMiB: -1, waveformBins: 0 } })).toBe(false);
});
