# CA Firm WorkLog

Office work diary and task management for a Chartered Accountancy firm.

## 🎙️ Highlight: assign tasks by voice

The Admin taps **one button** and speaks. The app does the rest.

> **Admin:** "Asha, TDS for Cedar Foods, tomorrow."
> **App:** "TDS for Cedar Foods, to Asha, by 1 January. Yes or no?"
> **Admin:** "Yes."
> ✅ Task assigned, and Asha gets a notification.

*(Names above are fictional.)*

- **Hands-free after one tap:** the task is read back aloud and confirmed by voice
- **English / Hinglish, हिन्दी and मराठी**
- **Asks only what is unclear:** employee, client or type of work
- **Never assigns without a clear "yes"**
- **No date spoken** means the task is due today
- **Live sound bar** shows that the microphone is hearing you (with Whisper enabled)

Recognition uses Whisper through Groq when a `GROQ_API_KEY` is set, and the browser's own speech recognition otherwise. Accuracy depends on the device, microphone, accent, background noise and internet connection.

**Privacy:** with Whisper enabled, recordings, employee names and client names are sent to Groq. With browser recognition, audio may be processed by the browser's speech provider. Get the firm's approval before using real client names.

## Features

| Area | What it does |
|---|---|
| Roles | Admin/CA and Employee, sign in with User ID and password |
| Task allotment | Assign, reassign, track progress, review, approve or return |
| Daily worksheet | Work diary with submit and correction flow |
| Attendance | Daily marking and records |
| Calendar | Statutory, firm and personal reminders |
| Payments | Invoices, receipts and follow-ups |
| Notifications | Push alerts and a notification centre |
| Installable app | Android, Windows and iPhone/iPad (Add to Home Screen) |
| Exports | Excel and PDF |

## Tech stack

React, TypeScript, Vite and Tailwind CSS · FastAPI and SQLAlchemy · PostgreSQL · Web Push · Docker

## Settings

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `JWT_SECRET` | Long random text for sign-in sessions (required) |
| `SETUP_CODE` | Needed once to create the first Admin account |
| `GROQ_API_KEY` | Optional, better voice recognition |
| `CRON_KEY` | Optional, for scheduled reminders |
| `COOKIE_SECURE` | `true` on HTTPS |
| `OFFICE_TIMEZONE` | For example `Asia/Kolkata` |

Set these on the hosting service. Never commit real values.

## Deploy

`render.yaml` sets up a free Render web service. Use it with a PostgreSQL database such as Neon, enter the settings above, and complete **First-time setup** in the browser.

Free hosting sleeps when idle, so the first visit can take about a minute.

## Run locally

Needs Python 3.11+, Node 20+ and PostgreSQL 14+.

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                # then edit it
alembic upgrade head

cd ../frontend
npm ci && npm run build

cd ../backend
uvicorn app.main:app --port 8000
```

Open http://localhost:8000

## Tests

The tests wipe their database, so use a separate one whose name ends in `_test`.

```bash
cd backend
pip install pytest httpx
TEST_DATABASE_URL=postgresql+psycopg://USER:PASSWORD@localhost:5432/worklog_test python -m pytest
```

## Before using real office records

- Set up and test database backups. Do not run backups from a public repository.
- Use HTTPS and keep all secrets outside the code.
- Run a single server process (the sign-in attempt limit is held in memory).
