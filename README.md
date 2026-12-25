# CA Firm WorkLog (Phase 1)

Office work diary with CA review. FastAPI + PostgreSQL + React/TypeScript.

## What is in Phase 1
- Sign in / sign out, two roles enforced by the server
- Employee: dashboard, add and edit tasks, diary with filters, submit, correct and resubmit
- CA: overview, review queue, filters and search, approve, request correction (comment required)
- Every version and review action is kept; the database refuses to delete history

Also included: CA screen to add employees and clients.

Not built yet: audit-log viewer, notifications (Phase 2); reports,
Excel/PDF export, automated backups and restore, advanced analytics (Phase 3).

To deploy online, follow [DEPLOY.md](DEPLOY.md).

## Run locally
Needs Python 3.11+, Node 20+, PostgreSQL 14+.

1. Create the database (in `psql` as the postgres user). Use your own password.

       CREATE USER worklog WITH PASSWORD 'choose-a-password';
       CREATE DATABASE worklog OWNER worklog;

2. Backend

       cd backend
       python -m venv .venv
       source .venv/bin/activate          # Windows: .venv\Scripts\activate
       pip install -r requirements.txt
       cp .env.example .env               # Windows: copy .env.example .env
       # edit .env: DATABASE_URL and JWT_SECRET
       alembic upgrade head

3. Frontend (builds into `frontend/dist`, which the backend serves)

       cd ../frontend
       npm ci
       npm run build

4. Start

       cd ../backend
       uvicorn app.main:app --port 8000

   Open http://localhost:8000

For frontend development run `npm run dev` alongside the backend and open the Vite address.

## Accounts and clients
**Try it with fictional data** (empty database only):

    DEMO_PASSWORD='at-least-10-chars' python -m app.seed
    # Windows PowerShell: $env:DEMO_PASSWORD='at-least-10-chars'; python -m app.seed

Sign in as `ca@demo.local` (CA) or `asha@demo.local` (employee).

**For real use**, start from a fresh database, not the demo one:

    python -m app.manage create-user --role admin --name "CA name" --email ca@yourfirm.in
    python -m app.manage create-user --role employee --name "Staff name" --email staff@yourfirm.in
    python -m app.manage add-client "Client name"

## Tests
The tests wipe their database, so they need a separate one ending in `_test`:

    CREATE DATABASE worklog_test OWNER worklog;
    TEST_DATABASE_URL=postgresql+psycopg://worklog:PASSWORD@localhost:5432/worklog_test python -m pytest

## Backups: not automated yet
Until Phase 3, take a manual backup daily and keep it on a different machine or drive:

    pg_dump -h localhost -U worklog -Fc -f worklog-YYYY-MM-DD.dump worklog

Restore into a new, empty database (never over the live one), check it, then point
`DATABASE_URL` at it:

    createdb -h localhost -U postgres -O worklog worklog_restored
    pg_restore -h localhost -U worklog --no-owner -d worklog_restored worklog-YYYY-MM-DD.dump

## Before using it with real office records
- Serve it over HTTPS (reverse proxy) and set `COOKIE_SECURE=true`.
- Delete-protection triggers stop the application and ordinary SQL from removing history.
  The database owner can still drop them, so backups are essential. Phase 3 should also run
  the app under a database user that does not own the tables.
- The sign-in attempt limit is held in memory: run a single server process.
