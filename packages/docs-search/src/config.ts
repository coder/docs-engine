export const MODEL = "Xenova/all-MiniLM-L6-v2";
export const REVISION = "751bff37182d3f1213fa05d7196b954e230abad9";
export const DIMENSIONS = 384;
export const MAX_TOKENS = 240;
export const OVERLAP_TOKENS = 32;
export const VECTOR_WEIGHT = 0.75;
export const KEYWORD_WEIGHT = 0.25;
export const RRF_K = 60;
export const CANDIDATE_LIMIT = 30;
export const MODEL_FILES = [
  "config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "special_tokens_map.json",
  "vocab.txt",
  "onnx/model_quantized.onnx",
];
