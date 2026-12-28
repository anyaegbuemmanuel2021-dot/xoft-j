import os from 'node:os';
import fs from 'node:fs';
import { execFile } from 'node:child_process';

// Only NVIDIA GPUs can be detected this way; anything else is reported as unknown, not as absent.
const nvidia = () => new Promise((ok) => execFile('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { timeout: 4000, windowsHide: true }, (err, out) => ok(err ? null : out.trim().split(/\r?\n/).filter(Boolean).map((l) => { const [name, mb] = l.split(',').map((x) => x.trim()); return { name, memoryGb: +(mb / 1024).toFixed(1) }; }))));

// A rough starting point for quantised local models, not a benchmark.
export function localModelAdvice(ramGb) {
  if (ramGb < 7) return 'Little memory for local models: try 1B or smaller, or use cloud models.';
  if (ramGb < 15) return 'Models of about 1B to 4B parameters should fit.';
  if (ramGb < 31) return 'Models of about 7B to 8B parameters should fit.';
  return 'Models of about 14B parameters should fit; larger ones may be slow without a GPU.';
}

export async function hardware(dir) {
  let disk = null; try { const s = fs.statfsSync(dir); disk = +((s.bavail * s.bsize) / 1e9).toFixed(1); } catch { /* unsupported */ }
  const ramGb = +(os.totalmem() / 1e9).toFixed(1);
  return { cpu: os.cpus()[0]?.model || 'unknown', cores: os.cpus().length, ramGb, ramFreeGb: +(os.freemem() / 1e9).toFixed(1), diskFreeGb: disk, gpus: await nvidia(), advice: localModelAdvice(ramGb) };
}
