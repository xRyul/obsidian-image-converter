/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument */
import type { TFile } from 'obsidian';
import type { BatchImageProcessor } from '../../src/BatchImageProcessor';
import type { BatchScope } from '../../src/batch/batchImages';
import { readLegacyBatchSettings } from '../../src/settings/legacyBatchSettings';

// Each run takes its options from the plugin settings the test sets up, as older versions stored them
function run(batch: BatchImageProcessor, scope: BatchScope): Promise<void> {
  const { options, skip } = readLegacyBatchSettings((batch as any).plugin.settings, scope.type === 'vault' ? 'vault' : 'noteOrFolder');
  return batch.run(scope, options, skip);
}

export const runNote = (batch: BatchImageProcessor, file: TFile) => run(batch, { type: 'note', file });
export const runFolder = (batch: BatchImageProcessor, path: string, recursive: boolean) => run(batch, { type: 'folder', path, recursive, source: 'direct' });
export const runLinkedInFolder = (batch: BatchImageProcessor, path: string, recursive: boolean) => run(batch, { type: 'folder', path, recursive, source: 'linked' });
export const runVault = (batch: BatchImageProcessor) => run(batch, { type: 'vault' });
