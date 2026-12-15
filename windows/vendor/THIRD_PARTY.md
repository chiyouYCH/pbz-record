# Third-party components

The Windows helper uses the following MIT components for read-only PBZS
decoding. Preserve this file and both accompanying license files when
redistributing the helper.

## SaveSmith

- Source: <https://github.com/gundamff/SaveSmith>
- Fixed revision: `bc08b5477a3991045d3fa86cf0d90dbb75d42dd0`
- Format/decoder source: [Phantom Blade Zero module at that revision](https://github.com/gundamff/SaveSmith/tree/bc08b5477a3991045d3fa86cf0d90dbb75d42dd0/src/games/phantom-blade-zero)
- Synthetic test vectors: [tests at that revision](https://github.com/gundamff/SaveSmith/tree/bc08b5477a3991045d3fa86cf0d90dbb75d42dd0/tests/phantom-blade-zero)
- License: MIT, copyright 2026 SaveSmith contributors; full notice in
  [SaveSmith-LICENSE](./SaveSmith-LICENSE).

`../lib/pbzs.mjs` adapts PBZS container validation, the public build-format
AES-256-GCM key and read/decode behavior to Node.js built-ins. It validates
directory authentication, contiguous slot extents, size limits and decoded
lengths. `../tests/pbzs.test.mjs` adapts the upstream synthetic fixture layout
and Oodle byte vector. Its AES sealing helper only constructs in-memory test
fixtures. The application includes no upstream save serializer, save editor
or writeback operation.

## oozextract 0.5.7

- Package: <https://crates.io/crates/oozextract/0.5.7>
- Repository revision recorded by the crate:
  `8acaeb2bc375dd56c413a83aae4e87156136fdac`
- Fixed package archive SHA-256:
  `890a74cc43300b8e482f62f989bcab89ec760921b0cea87aa5bbb7fdfef1c013`
- Vendored WASM and JavaScript glue were copied from the fixed SaveSmith
  revision above, which records a build with wasm-bindgen `0.2.95` and the
  upstream `wasm` feature, without `x86_sse`.
- License declared by the package: MIT. Its source revision has no license
  file; [oozextract/LICENSE](./oozextract/LICENSE) preserves the canonical MIT
  notice carried by SaveSmith. Additional upstream build notes are retained
  in [oozextract/UPSTREAM.md](./oozextract/UPSTREAM.md); references there to
  Vite and application bundles describe the upstream project.

Verified local runtime artifacts:

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `oozextract/oozextract.js` | 6413 | `2ca8bca1a63e7ad41b4b3c9fe919c81ece3b696f2d14fc68838f75ff6c9e012c` |
| `oozextract/oozextract_bg.wasm` | 216370 | `a4207524a1edee6a67bd8fb3707011adb32a244595149d3ddf86fddedbc32a94` |

The helper initializes the vendored WASM from local bytes; end users do not
need Rust or a separately installed Oodle library. No proprietary game
binary, Oodle DLL, raw user save or decoded user data is bundled. Optional
real-save tests read only the external `PBZ_SAMPLE_DIR` directory.
