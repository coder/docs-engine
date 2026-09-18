import { env, pipeline } from '@huggingface/transformers';
import { resolve } from 'node:path';
import { MODEL, REVISION } from '../src/config.mjs';

export async function loadModel() {
  env.allowRemoteModels = false;
  env.localModelPath = `${resolve(import.meta.dirname, '../public/models', REVISION)}/`;
  return pipeline('feature-extraction', MODEL, { revision: REVISION, dtype: 'q8', device: 'cpu' });
}
