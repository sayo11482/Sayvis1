# Third-party notices: optional models and reviewed agent projects

## Agent projects in the conference directory

These are links and interoperability research, not bundled or automatically installed software. The cited revisions identify what was inspected, not a security audit or a promise about a later release:

- [OpenMausBot](https://github.com/milind-soni/OpenMausBot), reviewed at `85b1d919e258707854bc35d9d11e0ec7f9010086`: the main project lists Apache-2.0; upstream identifies separately licensed `enterprise/` material. The optional loopback integration does not bundle or start it; the separately obtained npm `0.1.78` was also run in a temporary Linux test against a synthetic local model. Its models, services, accounts, tools, cloud computers and packages have separate terms and costs. Ask mode is not isolation; review effective permissions and deployment before use. Android was not tested.
- [Mobilerun](https://github.com/droidrun/mobilerun) `v0.6.19` (formerly Droidrun) reports MIT for its core; dependencies, providers and later revisions have separate terms. Its telemetry code is enabled by default in that version and may include a goal and package name; `MOBILERUN_TELEMETRY_ENABLED=false` disables it for that version. It is not bundled, installed or integrated here.
- [Mobilerun Portal](https://github.com/droidrun/mobilerun-portal) `v0.7.25` reports AGPL-3.0-or-later. It is an independently distributed Android Accessibility application, not included or connected here. Its local HTTP server can listen beyond loopback and its permissions are sensitive; review the license, network exposure and privacy before any use or distribution.
- [MuseBot](https://github.com/yincongcyincong/MuseBot), reviewed at `0848cad3b0b9c00ad0774f2c15df56748fe6cbc0`: MIT as reported by its repository. This project is distinct from the hosted Muse product by Meta; neither has an automatic integration here.
- [OpenClaw](https://github.com/openclaw/openclaw), reviewed at `969e7971308db2356c13b4a75df7d161d6c60dff`: MIT as reported by its repository. Host tools and untrusted skills require independent review and isolation; nothing is installed automatically.
- [smolagents](https://github.com/huggingface/smolagents), reviewed at `30bb1161095dbae2271e6bc3cc4c219cc3897a57`: Apache-2.0 as reported by its repository. Executing generated code is a separate security risk; nothing is installed automatically.

Check each upstream license, dependencies, trademarks, revisions and current terms before distribution or use. Provider services and model licenses are independent from an agent harness's license.

## Optional Qwen2.5-Coder language model

The optional **Qwen2.5-Coder-1.5B-Instruct GGUF** is published by the Qwen team under [Apache License 2.0](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF); the Apache text is in `docs/third-party/Apache-2.0-tiny-ava.txt`. The weights are not included here. `tools/install_coder_model.py` explicitly downloads 23 files from the third-party `lucavirtuoso/labs-ai-models` mirror at commit `1d1685cdfebf50ea2cef53441d99fee56f78ae0b` and verifies the combined file's pinned size and SHA-256 against the [Qwen-published GGUF identity](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/blob/38f6bab61d341b23a6c00226f32c0d6148bf9f43/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf). The mirror is not the model author. A matching hash identifies the bytes, not the trustworthiness of the download channel, model behavior, suitability or legal advice. Consult the upstream model card and license before redistribution or commercial use.

## Optional voice models

The optional neural voice is **Powered by tiny-ava (Mehdi Allahyari / OncillaAI)**: https://huggingface.co/mehdi-hf/tiny-ava. The tiny-ava v2 model weights are offered by their author under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The model is not included in this repository; the optional installer downloads a pinned copy. The upstream model card attributes its architecture to tiny-voca (Muhammed Nazeem), its Mana training data to Mahta Fetrat et al. (Mana-TTS, CC0), and English voice data to tiny-voca (CC BY 4.0). Review the model card and applicable terms before redistribution or commercial use.

`backend/sayvis/tiny_ava.py` adapts phoneme tables and English fallback rules from the tiny-ava web worker at commit `cfc21c2fda8c5808096db5e5fbb6d10ff36adbbf`. The upstream code is Apache-2.0; a copy is in `docs/third-party/Apache-2.0-tiny-ava.txt`. The Python frontend is a modified implementation with bounded requests, number normalization and server-side inference.

The optional Persian G2P ONNX encoder/decoder come from the tiny-ava repository and are associated with **persian-g2p-tiny**, whose model card reports MIT licensing. Its authors credit Elnaz Rahmati, Mahta Fetrat Qharabagh et al. and the Homo-GE2PE / HomoRich work: https://huggingface.co/mehdi-hf/persian-g2p-tiny. The model repository did not provide a separate LICENSE file when reviewed; independently verify the licensing and any required notices before redistributing the weights.

The downloaded English pronunciation lexicon is byte-identical (Git blob `7d74d35e416140428fcab093aa37a43b0279548d`) to `n4ze3m/tiny-voca/phonemizer/lexicon.tsv`. The upstream phonemizer lists the Carnegie Mellon Pronouncing Dictionary and Wikipedia Homograph Data as its sources. The CMU notice is reproduced in `docs/third-party/CMUdict-LICENSE.txt`; the homograph-data license is Apache-2.0, a copy of which is provided in `docs/third-party/Apache-2.0-tiny-ava.txt`. The lexicon is downloaded separately and is not included in this repository.

ONNX Runtime is independently distributed under the MIT License; see https://github.com/microsoft/onnxruntime/blob/main/LICENSE.

## Optional Vosk Persian recognition

[Vosk](https://github.com/alphacep/vosk-api) and the upstream `vosk-model-small-fa-0.42` model are listed under Apache-2.0; the license text is in `docs/third-party/Apache-2.0-tiny-ava.txt`. The model can be obtained from the [official model list](https://alphacephei.com/vosk/models). The optional installer instead pins individual files from the third-party `omid3098/Parspeak` GitHub repository at commit `188bdf502aab87852c89c1cff9eb4c82c1dd4234`; the model is not included here. These per-file hashes identify the mirror copy and have not been compared against an extraction of the official zip in this environment. Verify provenance and license terms before redistribution.

A checksum establishes file identity, not speech accuracy, authoritative provenance, or a legal opinion.
