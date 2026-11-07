# DSH sampling configuration

The pinned `@deepseek-ai/dsh-llm-pi-ai` adapter does not expose pi-ai's model
sampling settings. This patch adds `samplingParams` and
`samplingParamsByThinkingLevel` to its configuration and forwards them to pi-ai.
It does not replace the provider or intercept HTTP requests.

`npm ci` applies the patch; failure stops installation. When upgrading DSH,
remove it if upstream supports these fields, otherwise rebase it explicitly.
`test/sampling.test.ts` checks the actual HTTP body using our shipped configuration,
including switching reasoning back off.

The configured values follow [Qwen's model card](https://huggingface.co/Qwen/Qwen3.8-27B#best-practices).
