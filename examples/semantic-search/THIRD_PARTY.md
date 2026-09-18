# Component and source notices

This prototype uses these publicly available components. Their original licenses and notices apply; packaging the prototype does not relicense the Coder docs corpus or docs-engine.

| Component | Version or revision | License/source |
| --- | --- | --- |
| ZBSearch | 4.0.0 | [Apache-2.0](https://github.com/micheleriva/zbsearch/blob/main/LICENSE) |
| Transformers.js | 3.8.1 | [Apache-2.0](https://github.com/huggingface/transformers.js/blob/3.8.1/LICENSE) |
| ONNX Runtime | Node 1.21.0; web version pinned in package-lock.json | [MIT](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) |
| Vite | 6.4.1 | [MIT](https://github.com/vitejs/vite/blob/v6.4.1/LICENSE) |
| Xenova/all-MiniLM-L6-v2 ONNX weights | 751bff37182d3f1213fa05d7196b954e230abad9 | [Apache-2.0 model card](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9) |
| sentence-transformers/all-MiniLM-L6-v2 base model | Referenced by ONNX model card | [Model card and license](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) |

Transitive dependency versions and license identifiers are in `package-lock.json`; installed packages include their own notice files.

The sample content is a captured public export from https://coder.com/beta-docs/api/search on 2026-09-17, with SHA-256 `e218d06edfa0beea48b1bc767865364246eae15f911529485096521176aa7b6a`. Documentation content originates in [coder/coder/docs](https://github.com/coder/coder/tree/main/docs), whose [repository license](https://github.com/coder/coder/blob/main/LICENSE) applies as relevant. Results retain source links to the public documentation.

The reviewed rendering engine is [coder/docs-engine at 57a7743407a3d28a322d4d2e337a15dad528d9f4](https://github.com/coder/docs-engine/tree/57a7743407a3d28a322d4d2e337a15dad528d9f4). Its README states that its license is being finalized and its package manifests say `UNLICENSED`.
