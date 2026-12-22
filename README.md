# I PILL U · 대화형 AI 복약 관리

A conversational medication and symptom record-management prototype.  
ACRYL AI+X Hackathon · Team project · 2026

![I PILL U architecture from the original project presentation](docs/architecture.jpg)

## Overview

The prototype turns natural-language conversations into structured medication and symptom records, linked to a dashboard, calendar and checklist. The design separates language generation from deterministic record operations and sample-based checks.

## Architecture

| Component | Implementation |
| --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript; home, calendar, records and chat views |
| Server | Node.js built-in HTTP server |
| Database | SQLite, structured records per account |
| AI | Gemini API with function calling |
| Application logic | Named tools for medication/symptom records, checklist display and DUR sample lookup |
| Account/session | scrypt password hashing and HTTP-only session cookie |

A user message is sent to the server. Gemini can request registered functions; the server executes the corresponding application tool with structured arguments and returns the result to the model. Application code handles record changes and checks; actual intake is recorded only when a user checks an item.

## Run locally

Requires **Node.js 22.13 or newer**. The original app has no third-party npm dependencies.

1. Obtain the original project DUR demonstration JSON through an authorized source and place it at `data/prototype_dur.json`. This dataset is not redistributed in this repository.
2. Copy `.env.example` to `.env` and enter your own Gemini API key. Never commit `.env`.
3. Start the server:

```bash
npm start
```

Open `http://127.0.0.1:3000` in your browser. The SQLite database is created on first run.

To try the project with the included mocked LLM instead of an API key (the original DUR sample is still needed):

```bash
node test/dev-fake.js
```

Open `http://127.0.0.1:3100`. The fake LLM responds to predefined test patterns and uses a temporary database.

## Tests

```bash
npm test
```

The original logic and HTTP server tests were executed successfully using the original local DUR sample and a mocked LLM. Live Gemini was not contacted. The checked-in tests depend on the original dataset, so they require the local data file described above.

## Source structure

```text
I-PILL-U/
├── README.md
├── package.json
├── .env.example
├── server.js
├── dur.js
├── public/
│   ├── index.html
│   ├── app.js
│   ├── logic.js
│   ├── style.css
│   └── login-bg.webp
├── data/
│   └── README.md
├── docs/
│   └── architecture.jpg
└── test/
    ├── logic.test.js
    ├── server.test.js
    ├── fake-llm.js
    └── dev-fake.js
```

## Scope and safety

- Hackathon prototype, **not a clinically validated medical service**.
- The original data used a limited MFDS DUR sample. A missing match does not establish safety. Half-life information is approximate.
- The public source excludes credentials, live patient records, databases, and raw DUR sample data (redistribution terms were not verified).
- Real-world deployment would require independent clinical, privacy and security review. In particular, the prototype stores health records in SQLite without at-rest encryption, and LLM calls transmit context to an external service. Do not enter actual private health information in a public demonstration.

## Project credit

ACRYL AI+X Hackathon team project. This repository presents the team's project in Jiwon Yoo's academic portfolio.

[Academic homepage and offline demo](https://jiwyoo05.github.io/#ipillu)
