import { spawnSync } from 'node:child_process';
import { toolchainEnv } from './toolchain.mjs';
const result = spawnSync('cargo', process.argv.slice(2), { env: toolchainEnv(), stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
