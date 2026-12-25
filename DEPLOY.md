# WorkLog: switch the live app to the new version

Your old database stays untouched. It is your backup.

## 1. New empty database (neon.com)
New project, region **Singapore**. Press **Connect**, turn pooling **off**, copy the string.
Do not send it in chat.

## 2. Settings (render.com > worklog > Environment)
- `DATABASE_URL`: paste the **new** string. Choose **Save only**.
- Add `SETUP_CODE`: any secret of 8+ characters. Choose **Save only**.
- Delete `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

## 3. Code (github.com)
Unzip `worklog-v2.zip`. Repository > **Add file > Upload files**, drag in everything **inside**
the `worklog` folder, then **Commit**. Render redeploys by itself. If it does not, press
**Manual Deploy > Deploy latest commit**.
Delete the old file `backend/app/bootstrap.py` in GitHub (it is no longer used).

## 4. First sign-in
Open the app. It shows **First-time setup**. Enter the setup code, your name, User ID
(for example CAADMIN01) and password. The setup screen then closes for good.
Under **Team and settings** set the reporting time, add employees (EMP001, EMP002) and clients.

## 5. Backups (do not skip)
1. GitHub > **Add file > Create new file**, name it `.github/workflows/backup.yml`,
   paste the contents of the `backup.yml` file, commit.
2. **Settings > Secrets and variables > Actions**: add `DATABASE_URL` (new string) and
   `BACKUP_PASSPHRASE` (long; write it on paper, backups cannot be opened without it).
3. **Actions > Database backup > Run workflow**. Wait for the green tick.

The repository must be **Private**. Daily copies are kept 30 days, monthly copies 12 months.

## Restore (test once, into a new empty Neon database)
Needs PostgreSQL 18 tools and GnuPG:

    gpg -o db.dump -d worklog-DATE.dump.gpg
    pg_restore --no-owner -d "NEW_DATABASE_STRING" db.dump

Then put that string in `DATABASE_URL` on Render.

## Limits of free hosting
The app sleeps after 15 idle minutes (first visit then takes about a minute). Neon free gives
1 GB and only about 6 hours of point-in-time restore. The backups above are your protection.
