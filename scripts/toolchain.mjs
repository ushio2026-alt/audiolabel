import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { delimiter } from 'node:path';

export function toolchainEnv() {
  const local = resolve('.tools/cargo');
  if (!existsSync(resolve(local, 'bin/cargo'))) return process.env;
  return { ...process.env, CARGO_HOME: local, RUSTUP_HOME: resolve('.tools/rustup'), PATH: `${local}/bin${delimiter}${process.env.PATH}` };
}
