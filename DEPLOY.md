# Put WorkLog online for free

App on Render's free plan, database on Neon's free plan. No card should be asked for.
If either site asks for payment, stop and check before entering anything.

## 1. Database (neon.com)
1. Sign up, create a project, region **Singapore**.
2. Press **Connect**, turn connection pooling **off**, and copy the connection string.
   It is a secret: never put it in the code or send it in chat.

## 2. Code (github.com)
1. New repository, **Private**.
2. Unzip `worklog-deploy.zip` and upload everything **inside** the `worklog` folder.
   `render.yaml`, `Dockerfile` and the `.github` folder must be at the top level.
   `.github` may be hidden: turn on hidden files. If it does not upload, use
   **Add file > Create new file**, name it `.github/workflows/backup.yml`, and paste its contents.

## 3. App (render.com)
1. Sign up with GitHub. **New > Blueprint**, choose the repository.
2. Enter: `DATABASE_URL` (the Neon string), `ADMIN_EMAIL` (CA's email),
   `ADMIN_PASSWORD` (10+ characters).
3. **Apply**, wait for **Live**, open the address and sign in.
4. Delete `ADMIN_PASSWORD` under the service's **Environment**.
5. In the app open **Team and clients**: add each employee, then paste the client list.

## 4. Daily backups
1. GitHub repository > **Settings > Secrets and variables > Actions**. Add `DATABASE_URL`
   (the same Neon string) and `BACKUP_PASSPHRASE` (long; keep a copy on paper, because
   backups cannot be opened without it).
2. **Actions > Database backup > Run workflow**. It must finish with a green tick.
3. Backups are kept 30 days. On the 1st of each month download one and keep it in the office.
4. Test a restore once, into a new empty Neon database (needs PostgreSQL 18 tools and GnuPG):

       gpg -o db.dump -d worklog-DATE.dump.gpg
       pg_restore --no-owner -d "NEW_DATABASE_STRING" db.dump

## Limits of free hosting
- The app sleeps after 15 minutes without use; the next visit takes about a minute.
- Neon free: 1 GB storage, and point-in-time restore of only about 6 hours.
- Free plans can change. The daily backup is your protection.
