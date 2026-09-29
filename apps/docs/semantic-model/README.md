# Semantic search model

The token embedding table of [minishlab/potion-base-8M](https://huggingface.co/minishlab/potion-base-8M) at revision `bf8b056651a2c21b8d2565580b8569da283cab23`, MIT licensed by Minish Lab.
`tokens.i8` is its `model.safetensors` quantized to int8 with one global scale, and `vocab.txt` is its WordPiece vocabulary, unchanged.
`scripts/semantic-index.mjs` reads these files, so no build downloads a model.

To regenerate, download `vocab.txt` and `model.safetensors` at that revision into a directory and run `node --import tsx scripts/vendor-semantic-model.mjs <dir>` from `apps/docs`; the script checks both files against pinned SHA-256 digests.
