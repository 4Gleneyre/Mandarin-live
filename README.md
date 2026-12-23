# Mandarin Live

A phone-first web app (installable PWA) for live Mandarin transcription and English translation.

- Default engine: **ElevenLabs Scribe v3 Live** through AllModels, streamed via the Cloudflare Worker relay in `relay/`, so Mandarin words appear as they are spoken; each phrase is translated after it ends. It also tells speakers apart: each line is labeled Speaker 1, Speaker 2, … as people talk, and the labels are saved with the session. Gemini Transcribe Live and Gemini Live 1 run on the Google key.
- Model picker on the main screen: Gemini Live 1, Alibaba Fun-ASR Flash, ElevenLabs Scribe v3, Microsoft MAI-Transcribe-2.5, Mistral Voxtral Small Transcribe 3, Gemini Transcribe Live 1, OpenAI GPT Transcribe, or any audio model on OpenRouter. Models other than Gemini Live 1 are translated by OpenRouter or Gemini text models.
- API keys are entered in the app and kept only in the browser (localStorage). Providers that don't allow browser calls go through `/api/stt`, which forwards the request and stores nothing.
- Username/password accounts (scrypt-hashed, HttpOnly session cookie) with session history in Neon Postgres, cached on the device in IndexedDB.

## Run

Static files in `public/`, Vercel functions in `api/`. Needs `DATABASE_URL` (Neon Postgres); the schema is created on first request. Optional `SIGNUP_CODE` requires an invite code to create accounts.

```
vercel dev
```

Pushes to `main` deploy to production on Vercel (https://mandarin-live.vercel.app).
