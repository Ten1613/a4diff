import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const directory = resolve(process.env.A4_PROJECT_DIR || '.', '.a4diff');
const file = join(directory, 'baseline.pdf');
export const maxBaselineBytes = 32 * 1024 * 1024;

export function isBaselinePdf(data) {
  return data.length <= maxBaselineBytes &&
    data.subarray(0, 5).toString('ascii') === '%PDF-' &&
    data.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF');
}

async function verifyDirectory() {
  if (!(await lstat(directory)).isDirectory()) throw new Error('.a4diff must be a directory.');
}

export async function readBaseline() {
  try {
    await verifyDirectory();
    const entry = await lstat(file);
    if (!entry.isFile() || entry.size > maxBaselineBytes) {
      throw new Error('The baseline must be a regular PDF file of at most 32 MiB.');
    }
    return await readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function writeBaseline(data) {
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  await verifyDirectory();
  const temporaryFile = join(directory, `baseline-${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryFile, data, { flag: 'wx', mode: 0o600 });
    // Readers and concurrent requests see a complete previous or new baseline.
    await rename(temporaryFile, file);
  } catch (error) {
    await rm(temporaryFile, { force: true }).catch(() => {});
    throw error;
  }
}
