# Falcon provider scope for TURATH

Falcon-OCR-Arabic is the most relevant Falcon image-reading candidate for TURATH, but production access is the blocker. TII reports Arabic handwriting results for it, while its published access links point to a playground rather than a verified developer API or downloadable Arabic checkpoint. For an implementable text-stage experiment, start with the downloadable `tiiuae/Falcon-H1-7B-Instruct`, retaining Google for image pass 1. [1] [2] [3] [4]

**Prepared for Adam · Manus AI · 14 December 2026.** This is scope only. No Falcon implementation, inference, provider setup, account creation, secrets or purchases occurred.

## Which models can read page images?

| Option | Image reading and Arabic handwriting | Translation and metadata role | Recommendation |
|---|---|---|---|
| **Falcon Arabic**, original 7B Base/Instruct family | Text language model; no documented image-input interface. Arabic language support does not make it an OCR model. [5] | Potential Arabic text translation and metadata pass 2. TII demonstrates translation but says it was not specifically fine-tuned for it. | Defer until a production endpoint and governing licence are established. |
| **Falcon-H1**, original family; reference `tiiuae/Falcon-H1-7B-Instruct` | Text-only causal model with hybrid Transformer/Mamba architecture. No documented image-input interface. Arabic is among its native training languages. [3] [4] | Candidate for text pass 2 after Google image pass 1. Archival translation and metadata quality need evaluation. | First downloadable text-stage candidate, conditional on licence and serving validation. |
| **Falcon-H1-Arabic**, Arabic-specialized H1 family | Arabic text model, not documented image OCR. TII lists 3B, 7B and 34B variants and Modern Standard Arabic plus dialects. [6] | Promising Arabic-focused text pass 2. The release supports text understanding and reasoning, not a TURATH translation/metadata result. | Ask TII about production access alongside original Falcon Arabic. Published links inspected here lead to chat; no exact deployable API/checkpoint ID established. |
| **Falcon-H1R-7B** | Reasoning-focused causal text model; no documented image-input interface. [7] [8] | Possible pass 2, but published evaluations emphasize mathematics, coding and science rather than Arabic archival translation. | Defer unless a specific reasoning benefit warrants its longer outputs and latency. |
| **Falcon 3**, original text checkpoints | Original text models are not image models. Their listed languages include English, French, Spanish and Portuguese. TII separately advertises Falcon3 multimodal/vision functionality with English processing; an exact downloadable vision checkpoint was not established. [9] [10] [11] | French/English text-stage candidate, weaker documented fit for Arabic than H1. | Do not prioritize for Arabic. Do not send image requests to the text checkpoint. |
| **Falcon-OCR 1.5**, `tiiuae/Falcon-OCR`, 270M | Genuine image-to-text model. The updated card names handwriting and historical/degraded scans. The Arabic release article reports that the base model performs worse than the Arabic adaptation on its Arabic benchmark. [1] [12] | OCR pass 1, not an established Arabic translation/metadata model. Outputs plain text, formula LaTeX or table HTML. | Concrete self-hostable OCR baseline; not a proven replacement for Google on TURATH manuscripts. |
| **Falcon-OCR-Arabic**, 270M | Genuine Arabic image OCR. TII reports about **78% handwritten-text accuracy** and **81.9% overall Arabic text accuracy** on its benchmark. [1] [2] | Specialized recognition/extraction pass 1. A separate text model is still the sensible design for translation and TURATH-specific JSON metadata. | Most relevant Arabic image candidate, conditional on production access and terms. |

Original H1 has published scales 0.5B, 1.5B, 1.5B-Deep, 3B, 7B and 34B, with Base/Instruct and quantized variants. [13] H1R’s verified repositories include `tiiuae/Falcon-H1R-7B`, `tiiuae/Falcon-H1R-7B-GGUF` and `tiiuae/Falcon-H1R-7B-FP8`. [7] [14] Falcon3’s original text family uses 1B, 3B, 7B and 10B size labels. [10]

**Falcon-Perception** (`tiiuae/Falcon-Perception`) is an adjacent native-multimodal model for image understanding, detection and segmentation. Its shared inference repository also names OCR. It is not established here as an Arabic handwriting or translation/metadata model. Self-hosted inference code is available, but model-weight licensing, hosted-provider access and a model-specific tariff remain unresolved. An adapter would need custom image/task mapping and a separate translation stage; allow roughly 3–6 application engineer-days plus 3–6 hosting days, excluding task evaluation. Prioritize the specialized OCR model over this broader vision model for document transcription. [21]

### What the Arabic OCR result means

TII’s Arabic OCR article describes 11,974 real-world samples. It defines text accuracy as 100 minus mean normalized edit distance per page, including diacritics. The article reports 78.1% for handwritten text; the current product page displays 78.0% on 947 handwritten samples. Both place it behind Gemini 3.5 Flash on that category. The approximate figure above avoids implying that these slightly different published values are identical. [1] [2]

These are publisher-reported results, not independent TURATH tests. They do not establish accuracy on Behna correspondence, Muharaf, historical Ruqʿah, mixed French/Arabic pages, names or financial figures. The metric is also not directly interchangeable with TURATH’s previous corpus-level CER/WER protocol. A future evaluation should keep the same page images, ground truth and scoring method across candidates.

The downloadable **base** `tiiuae/Falcon-OCR` is not the Arabic adaptation. The Arabic article itself compares them and reports a substantial improvement from adaptation. Its links and community questions do not establish that the Arabic weights have been released. Do not label the base checkpoint as Falcon-OCR-Arabic. [1] [12]

## Access and licences

| Option | TII production API | Hugging Face Providers / Endpoints | Together | Self-hosting and licence |
|---|---|---|---|---|
| Original Falcon Arabic | Chat and translation demo documented; no verified developer base URL, API model ID, tariff or production terms. [5] [15] | Collection contains demo/details material; no verified serverless mapping or deployable dedicated checkpoint. | No verified Falcon-specific public entry or tariff. [16] [17] | Downloadable release unresolved. Launch licence wording conflicts with a later model-author statement that it is closed-source/chat-only. Obtain exact rights before planning hosting. [5] [18] |
| Original Falcon-H1 | TII demo/chat exists; local API examples are self-hosted, not TII-hosted production APIs. [3] | Exact 7B Instruct card says **no Inference Provider deployment**. Dedicated Endpoint/custom-container compatibility requires validation. [4] | No verified serverless entry; general custom dedicated inference is offered, but H1 acceptance is unconfirmed. [16] [17] | Downloadable. TII documents Transformers, vLLM, SGLang, llama.cpp and MLX. Weights are labelled **Falcon-LLM License**, not simply Apache 2.0. [3] [4] |
| Falcon-H1-Arabic | Official release links to Falcon Chat; production API contract not established. [6] | Exact downloadable checkpoint/provider mapping not established from the inspected release. | No verified model-specific entry. | Public model-size claims are not a verified weights release. Exact checkpoint and licence need confirmation. |
| Falcon-H1R | No verified TII production API contract. | Main BF16 checkpoint has **no Inference Provider deployment**. Dedicated deployment is a separate compatibility question. [7] | No verified model-specific serverless rate or deployment. | Downloadable BF16/GGUF/FP8 variants; Transformers, vLLM and SGLang documented. Weights link Falcon-LLM terms. [7] [14] |
| Falcon3 text | No verified production developer API contract. | Exact 7B Instruct has **no Inference Provider deployment**; dedicated custom hosting remains conditional. [9] | No Falcon entry in inspected serverless Chat/Vision catalogue. [17] | Downloadable. **TII Falcon-LLM License 2.0**, modified Apache-based terms with acceptable-use and notice obligations. [19] [20] |
| Base Falcon-OCR 1.5 | Demo/playground is not a production API contract. | Exact card says **no Inference Provider deployment**. Dedicated deployment would need the custom architecture/container. [12] | No verified Falcon OCR entry or tariff; generic custom-GPU support does not guarantee acceptance. | Downloadable weights card identifies **Apache-2.0**. CUDA/PyTorch, MLX and a documented vLLM/pipeline Docker route exist. [12] [21] |
| Falcon-OCR-Arabic | Playground `ocr.arabic.aidrc.tii.ae` documented. No verified production API, pricing or SLA. [1] [2] | No verified downloadable Arabic checkpoint or managed provider mapping. | No verified model-specific entry or tariff. | Arabic adaptation’s release and governing licence remain unresolved. Do not transfer the base model’s Apache licence to it. |

Hugging Face **Inference Providers** means an already hosted model accessed through a provider. **Inference Endpoints** means provisioned dedicated infrastructure. A downloadable model and a Deploy button do not establish serverless availability or guarantee that the architecture fits a standard Endpoint container.

The current TII model terms grant royalty-free copyright/patent rights where that licence has been applied. They require acceptable-use compliance, redistribution licence/notices, modification notices and certain derivative-work attribution. [22] These conditions matter for Falcon-LLM-licensed H1/H1R/Falcon3 weights. Pin the exact checkpoint’s applicable terms before commercial hosting; a repository code licence and a model-weight licence can differ. The checked original H1 7B file listing does not contain a standalone licence file. [23]

Apache-2.0 on the base OCR card is the simpler licensing path. Preserve required licence/notices and distinguish modified code/weights. This is a scoping summary, not legal clearance for a specific commercial deployment.

## Rough cost per 1,000 pages

Assume text pass 2 uses **2,000 input tokens and 1,500 final-output tokens per page**. That produces **2 million input tokens and 1.5 million final-output tokens** for 1,000 pages. The calculations use these explicit assumptions, not measured TURATH page lengths.

```text
Text pass2 cost = 2 × input price per million
               + 1.5 × output price per million
               + additional billable reasoning
Total page cost = image/OCR pass1 + text pass2 + other billable usage
```

No verified Falcon-specific public per-token tariff was established for the scoped models. Giving a dollar token bill for each would invent a price. For original Falcon Arabic, H1-Arabic and OCR-Arabic, missing production access also prevents a defensible self-hosting quote.

For downloadable H1, H1R, Falcon3 and base OCR, provisioned compute is a possible cost basis. Together publishes a general dedicated H100 rate of **$5.49/GPU-hour**. Hugging Face publishes a general Endpoint L40S rate of **$1.80/hour**. Neither is a Falcon-specific hosting offer. [16] [24]

| Provisioned-compute example | Explicitly hypothetical billable runtime for 1,000 pages | Calculated compute subtotal |
|---|---:|---:|
| One HF L40S instance, $1.80/hour | 1 hour | $1.80 |
| Same | 4 hours | $7.20 |
| One Together dedicated H100, $5.49/GPU-hour | 1 hour | $5.49 |
| Same | 4 hours | $21.96 |
| Two dedicated H100 GPUs at the same rate | 4 hours | $43.92 |

These examples are budget scenarios, **not runtime predictions or per-model quotes**. Actual cost is hourly rate × GPU/instance count × all billable hours. Model fit, custom-container support, cold starts, idle time, replicas, storage, network and taxes must be priced separately. H1R reasoning can increase runtime and billable generation. Image pass 1 is extra for every text-only option.

TII reports 2.9 images/second for base OCR’s layout+OCR pipeline on an A100 under high concurrency. [12] That is a particular published serving benchmark; it is not used here to promise TURATH batch time or Arabic fidelity.

## Code changes TURATH would need

A provider dropdown alone would not work. TURATH currently uses one project `modelName` for image reading and text extraction and calls Google’s direct OpenAI-compatible endpoint for Gemini. Text-only Falcon models need a different provider and stage selection.

Add a provider adapter with a server-side base URL, model identity, credential reference and capability flags. Keep it behind existing tRPC settings operations. Do not use Gemini-prefix routing for Falcon. The adapter should support either local OpenAI-compatible chat or the OCR pipeline request shape, depending on the chosen service.

Separate image pass 1 from text pass 2 while preserving existing projects’ single-model behavior. A safe future design could store optional stage overrides in an existing configuration structure, if suitable, or propose a later schema change for approval. No migration is needed for the present scope, and none was created or applied.

Validate final translation/metadata JSON locally. OpenAI-compatible branding does not prove support for TURATH’s exact `response_format` schema. OCR plain text, table HTML and formula LaTeX are not TURATH’s metadata schema. H1R additionally separates reasoning from final content; do not parse its reasoning as the JSON answer. [7] [12]

Preserve prompts/glossaries and human review. Add provider/stage provenance, bounded timeout/cancellation and explicit empty/truncated/refusal handling. Cover routing, missing credentials, schema mismatch and stage transitions with mocked tests before authorizing live archive evaluation.

## Effort and decision

| Route | Estimated application work | Separate hosting/operations setup | Principal blocker |
|---|---:|---:|---|
| H1, H1R or Falcon3 text pass 2 | 4–8 engineer-days | 3–6 more if self-hosted | Lawful endpoint, runtime/schema compatibility and archival text quality |
| Base Falcon-OCR pass 1 | 3–6 engineer-days | 3–6 more if self-hosted | Custom runtime, Arabic handwriting performance and image/pipeline adapter |
| Falcon Arabic / H1-Arabic | 4–8 engineer-days once an endpoint exists | Not quotable until weights/rights exist | Access and exact terms |
| Falcon-OCR-Arabic | 3–6 engineer-days once an endpoint exists | Not quotable until weights/rights exist | Production access and Arabic adaptation licence |

Estimates assume one experienced TypeScript engineer and stable interfaces. They exclude provider procurement, licence review, ground-truth creation, live quality benchmarks, production load engineering and ongoing operations. Stage-splitting work is shared; do not sum two integrations without removing duplicated work.

For a future experiment, keep Google image pass 1 and evaluate original H1 on text pass 2 first. In parallel, seek an official production route for Falcon-OCR-Arabic and Falcon-H1-Arabic. Avoid H1R unless its reasoning improves a specific archival task, and avoid replacing image reading and translation simultaneously. No Falcon option was added to TURATH in this task.

## References

[1]: https://huggingface.co/blog/tiiuae/falcon-ocr-arabic "TII Falcon OCR Arabic technical release and publisher benchmark, October 2026"
[2]: https://falconllm.tii.ae/falcon-ocr-asr.html "TII Arabic OCR product page and handwritten-text category results"
[3]: https://github.com/tiiuae/falcon-H1 "TII Falcon-H1 repository and local serving instructions"
[4]: https://huggingface.co/tiiuae/Falcon-H1-7B-Instruct "TII Falcon-H1-7B-Instruct model card and provider status"
[5]: https://huggingface.co/blog/tiiuae/falcon-arabic "TII Falcon-Arabic article and model-author access statement"
[6]: https://falcon-lm.github.io/blog/falcon-h1-arabic/ "TII Falcon-H1-Arabic release, January 2026"
[7]: https://huggingface.co/tiiuae/Falcon-H1R-7B "TII Falcon-H1R-7B model card and reasoning-serving instructions"
[8]: https://falcon-lm.github.io/blog/falcon-h1r-7b/ "TII Falcon-H1R technical release"
[9]: https://huggingface.co/tiiuae/Falcon3-7B-Instruct "TII Falcon3-7B-Instruct text model card and provider status"
[10]: https://huggingface.co/blog/falcon3 "Falcon3 original release and text family sizes"
[11]: https://falconllm.tii.ae/falcon3/index.html "TII Falcon3 text and multimodal product page"
[12]: https://huggingface.co/tiiuae/Falcon-OCR "TII Falcon-OCR 1.5 weight card, Apache licence and serving documentation"
[13]: https://huggingface.co/collections/tiiuae/falcon-h1-6819f2795bc406da60fab8df "Official original Falcon-H1 collection"
[14]: https://huggingface.co/collections/tiiuae/falcon-h1r "Official Falcon-H1R checkpoint collection"
[15]: https://huggingface.co/collections/tiiuae/falcon-arabic "Official Falcon Arabic collection"
[16]: https://www.together.ai/pricing "Together public model and dedicated compute pricing, accessed 14 December 2026"
[17]: https://docs.together.ai/docs/serverless-models "Together public serverless Chat and Vision catalogue"
[18]: https://www.atrc.gov.ae/news/middle-easts-leading-ai-powerhouse-tii-launches-two-new-ai-models-falcon-arabic-the-first "ATRC Falcon Arabic and H1 launch release, May 2025"
[19]: https://falconllm.tii.ae/falcon3/falcon-3-terms-and-conditions.html "Falcon3-specific TII Falcon-LLM License 2.0"
[20]: https://falconllm.tii.ae/falcon3/falcon-3-acceptable-use-policy.html "Falcon3 acceptable-use policy"
[21]: https://github.com/tiiuae/falcon-perception "TII Falcon Perception and OCR inference repository"
[22]: https://falconllm.tii.ae/falcon-terms-and-conditions.html "TII model licence grants and conditions"
[23]: https://huggingface.co/tiiuae/Falcon-H1-7B-Instruct/tree/main "Exact original H1 7B repository file listing"
[24]: https://huggingface.co/pricing "Hugging Face dedicated Endpoint compute pricing, accessed 14 December 2026"
