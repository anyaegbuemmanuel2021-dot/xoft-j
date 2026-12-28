# OpenRouter setup

1. Create a key at openrouter.ai.
2. In XOFT open **Integrations**, choose type **OpenRouter**, paste the key and add it. (Or set `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` in `.env` before the first start.)
3. Press **Test**. New providers use **automatic free selection**: XOFT chooses from the current free models, tries up to 4 per request, rests ones that fail, prefers faster ones, and requires image support when an image is attached. To fix one model instead, press **Models** and **Use**.
4. **Quota** shows what OpenRouter reports for the key.

**Free-only mode** allows only OpenRouter models whose listed prices are all zero, plus Ollama on this computer. If the model list cannot be fetched or the model is not free, the request is not sent. The list is cached for 5 minutes, so a price change can take that long to apply. It does not cover speech-to-text or text-to-speech services.

Switching models helps when one model is busy or down. It does not raise your account's free daily request limit.

Not yet done: native tool calling, cost tracking, context-window trimming.

Not verified against the live OpenRouter service; tests use mocked responses.
