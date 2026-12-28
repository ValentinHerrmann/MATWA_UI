# MATWA Survey Matching

A self-hosted survey for **student–project allocation**. The workflow:

1. A lecturer creates a survey with projects, capacities and files (PDF and Markdown are shown
   inline).
2. Students rank the projects in a drag-and-drop UI, protected by an access code.
3. The lecturer calculates several allocations with one click, compares them, adjusts them if needed, and
   publishes one together with attached files.

- **Lightweight server:** one container with Node and SQLite. The matching itself happens in the
  creator's browser, without any other service; the server does no heavy work.
- **No accounts:** each survey gets a secret **admin link + PIN**, shown once at creation. An
  optional **admin link with PIN** (`#t=…&p=…`) signs in with one click; anyone holding it has full access.
- **Encrypted at rest:** titles, descriptions, projects, names, comments, rankings, codes, results and
  uploaded files are stored encrypted. The keys come from the survey's links, codes and PIN, and the
  server never stores them. Someone with shell access to the server cannot read survey data. See
  [Encryption at rest](#encryption-at-rest).
- **Protected surveys:**
  - Students need the full **survey link** (it carries a key after `#k=`) and the **access code** to
    see and fill in a survey.
  - Optionally, students can ask for a **random option** instead of ranking.
  - Each name can submit **once**; names are compared case- and whitespace-insensitively.
  - Results are **private**, **public**, or protected by a **separate code**.
- **Protected survey creation:**
  - a creation key (`CREATION_KEY`), or open to anyone (`ALLOW_OPEN_CREATION=true`);
  - optional Cloudflare Turnstile;
  - rate limits and quotas.
- **Languages:** German and English, switchable.
- **Expiry:** each survey sets its own expiry date (max. 1 year). After that, the survey and its
  files are deleted automatically.
- **Safe upgrades:** schema migrations run automatically, behind a verified backup, in a single
  transaction. See [docs/MIGRATIONS.md](docs/MIGRATIONS.md).

## Importing projects

Projects can be edited one by one in the web UI, or imported in bulk. Use **"Import from file"**
in the second step of a new survey or in the dashboard's *Options* step. The file is read **in the browser**.
You can review everything in a preview (titles, places, which files to include) before anything is
created. Projects and attachments then go through the normal API, so all limits and file checks apply.

| Input | Result |
|---|---|
| **Moodle** folder download (ZIP with one subfolder per project) | One project per subfolder. All files in the subfolder, at any depth, become attachments. A `description.md` (or `README.md`) in the subfolder becomes the description. Files at the top level are attached to the whole survey. A single wrapper folder is unwrapped and its name suggests the survey title. |
| **Artemis** export (ZIP with plain files) | One project per file. The title is derived from the file name: the shared prefix and the trailing submission id are removed, so `Abgabe_Lastenheft-nilssamuel-12153513.pdf` becomes `nilssamuel`. |
| `survey.json` | Survey settings and projects. Can be uploaded alone or placed at the root of a ZIP; its `files` entries are paths inside the ZIP, and a folder path attaches every file below it. |
| `options.csv` | Columns `title;description;capacity;files`. `,` also works as the separator, `files` are separated by `\|`, and German headers work too. Can be uploaded alone or placed at the root of a ZIP. |

For ZIPs without a config file, the dialog shows the detected layout (one project per folder or
one project per file) and lets you switch it. CSV files may be UTF-8 or Windows-1252 (Excel's
default in German locales). Templates for both config files can be downloaded in the import dialog. Access and results codes
are never imported; they are always generated.

```json
{
  "version": 1,
  "survey": { "title": "Seminar topics", "minRank": 1, "maxRank": 3, "randomEnabled": true, "closesAt": "2027-01-31T23:59",
              "expiryDate": "2027-06-30", "timezone": "Europe/Berlin", "resultsMode": "code" },
  "defaults": { "capacity": 2, "visibility": "both" },
  "options": [
    { "title": "Topic A", "descriptionMd": "Short **Markdown**.", "capacity": 3, "files": ["Topic A/brief.pdf"] },
    { "title": "Topic B", "files": ["Topic B/"] }
  ],
  "surveyFiles": [{ "path": "overview.pdf", "visibility": "survey_page" }]
}
```

## The dashboard

Longer tasks are split into steps with one question each. A new survey takes four: **Name**, **Options**, **Rules**,
**Check**. Everything that already has a sensible value (codes, comment, time zone, deletion date) is folded away under
*More settings*, and the last step sums everything up with a *Change* link per line. Students answer in three steps:
**Read**, **Choose**, **Submit**.

The admin dashboard follows the workflow in four steps: **Options**, **Collect answers**, **Allocate**, **Publish**. Each
step opens with how things stand and the one action that comes next; details are one click away. The list of all answers
is a page of its own (`?tab=collect&view=answers`) that stays usable with hundreds of students: search, filters, sorting,
multi-select with bulk lock/unlock/delete, and a demand table that shows how often each option was ranked 1st, 2nd and
3rd.

## Importing and exporting submissions

**Import** (*Submissions → Import submissions*): upload a CSV, TSV or text file, or paste rows straight from Excel. One
person per row: the name, then the choices in order, as project titles or numbers. The separator (`;`, `,` or tab) and
the encoding (UTF-8 or Windows-1252) are detected. Headers such as `Name;Kommentar;1. Wahl;2. Wahl` or
`First name;Last name;Choice 1`, including the app's own export, are recognised, and the columns can be adjusted. A
preview flags missing names, duplicate rows, names that already have a submission (skip or overwrite) and unknown
project titles, which you can map to a project or ignore once for all rows. An empty cell before a later choice is kept as
an empty rank, with a note in the preview; a column that is blank in every row is ignored unless its header names a choice.
Imported submissions are locked and marked as entered by you. The import is a single request (`POST /api/admin/:slug/submissions/bulk`) and is all-or-nothing.

A random entry (see below) is exported with `Random option` / `Zufallsplatz` as the only choice, and the import reads it
back.

**Export**, built in the browser from the decrypted data:

| What | Formats |
|---|---|
| Submissions (all or selected) | CSV for Excel (`;`, BOM), TSV, readable text |
| Demand per project | CSV |
| An allocation | per person (CSV/TSV), per project (CSV), per project as text for e-mail (download or copy) |
| Projects | `options.csv` and `survey.json`, which the project import reads again, to set up a similar survey |
| MATWA instance | instance text and legend (TSV) |

CSV cells that start with `=`, `+`, `-` or `@` are prefixed with `'`, so spreadsheets do not run them as formulas.

## Students without preferences

Students who did not submit can still get a place. A **random entry** is an answer without choices: its owner gets one of
the places left after the matching, drawn at random.

- **Students** can pick *I want a random option* instead of ranking, as long as the survey accepts answers. The teacher
  switches this on when creating the survey or in *Settings* (off by default).
- **Teachers** can add random entries at any time, also after the deadline and whether or not the setting is on, with
  *Collect answers → Add missing students*:
  - **Enter names:** type or paste the missing names, one per line.
  - **Compare with full list:** paste or upload the list of all students (one name per line, `Last, First`, or columns
    from Excel/CSV). The dialog shows who has not answered. Upper and lower case, the order of the name parts, accents and
    `ü`/`ue` do not matter. Answers that are not on the list are shown separately and can be matched to a missing student by
    hand; similar names are suggested. A matched answer takes the name from the list.

  Entries added this way are unlocked: as long as the survey accepts answers, students can still send their own answer,
  which replaces the entry.

  The list is compared in the browser and not saved. Only added and matched names are sent to the server.

## Demo survey

The home page offers **Try the demo** (`/demo`): a filled-in example survey that opens straight in the teacher view,
marked with a *Demo* banner on every page. It is **read-only**: the server answers every change to it with
`403 DEMO_READONLY`, and the UI hides or disables the controls that would change something. Visitors can also try the
student view (the access code is shown); their answer is not saved, but they see the confirmation students get.

It shows as much as one survey can: options with Markdown descriptions, an embedded picture, PDF and Markdown
attachments, a withdrawn option, survey files with each visibility, 28 answers (with comments, some imported from paper
forms, two unlocked), and four allocations. The rankings are realistic (at most half of the class can get its first
choice) and built so that the variants disagree without a clear winner: *Greedy* (recommended) gives the most
first choices (14 of 28) but sends three students to their 4th choice, *Generous* sends nobody below a 3rd choice but
gives only 12 first choices, *Cost-optimal* lies in between, and a manual adjustment of the Greedy result moves two
students by hand.

On the Allocate page, results are shown as *alternatives* named by what they optimise ("Most first choices", "Nobody
far down their list", "Best on average", "Adjusted by hand"), each with a one-line explanation.

- There is one demo survey per UI language (German and English). The server creates them at startup and renews them a
  week before their deadline, so the demo always shows a running survey; old ones are deleted. Their credentials are
  public on purpose (`GET /api/demo?lang=de|en`) and stored in the `meta` table.
- Wrong PINs and access codes never lock the demo, so nobody can lock other visitors out.
- `DEMO_SURVEY=false` turns it off and deletes the demo surveys.
- The content is in `server/src/demo/content.ts` and the calculated results in `server/src/demo/results.json`. After
  changing options, capacities or rankings, run `pnpm --filter ./server run demo:results` and bump `DEMO_CONTENT_VERSION`;
  a unit test fails while the stored results do not match the content.

## Imprint and privacy notice

`/impressum` and `/datenschutz` render the texts in `web/src/lib/legal.ts` (German, binding; English translation).
**Before going live, fill in the placeholders in `OPERATOR`** (e-mail address, hosting provider) and check that the
statements still match your deployment (Cloudflare proxy, Turnstile, data processing agreements).

## How the matching works

The teacher's browser calculates the allocation itself, with the open-source solver [HiGHS](https://highs.dev)
(WebAssembly, about 4 MB, loaded only then). No other service is involved, and the server does no heavy work. Three variants
are calculated. Each one gives a place to as many people as possible first, and then:

| Variant | Name in the app | Goal |
|---|---|---|
| Greedy | Most first choices | most 1st choices, then most 2nd choices, … |
| Generous | Nobody far down their list | fewest last choices, then fewest second-to-last choices, … |
| Cost-Optimal | Best on average | lowest average choice number |

**Speed** (all three variants together, Chromium on a 2.1 GHz server CPU): 0.6 s for 1000 people with 5 choices each among 60
options, 3 s for 2000 people with 10 choices among 100 options. A phone may take several times as long. The solver runs
in a worker, so the page stays usable.

The app encodes all submissions as an SPA (Student-Project Allocation) instance in the text format of
[MATWA](https://matwa.optimalmatching.com), a matching toolkit of the University of Glasgow:

- one lecturer whose capacity is the sum of all project capacities;
- every project supervised by that lecturer;
- unranked projects treated as unacceptable.

An instance contains **numbers only**, no names or titles. Student numbers are a seeded random permutation, so nobody has an
advantage from answering early when several allocations are equally good.

**Empty ranks:** if you remove a choice from an answer (*Collect answers*, open an answer, ✕), its rank stays empty and
the other choices keep theirs; a second ✕ closes the gap. MATWA's format has no empty rank, so each gap is written as a
placeholder project whose only place is taken by a placeholder student. The app leaves both out of its results.
The app remembers which options you removed: if the person gets none of their choices, they are not drawn into one of
those. You can untick this per option in the same dialog. A new answer from the student, or an import that overwrites the
answer, starts afresh.

The dashboard leads the teacher through four numbered steps: **1 Options**, **2 Collect answers**,
**3 Allocate**, **4 Publish** (plus Files and Settings).

In step **3 Allocate**:

1. **Calculate allocation** builds the instance and calculates the three variants. A progress panel shows each step and every
   variant's result as soon as it is ready.
   Then people who got none of their choices, and after them the random entries, are drawn into the places still free,
   also in the browser and with the seed of the calculation.
   All of this works while the survey is still open (an interim allocation). Each run is saved as a result;
   the best one (fewest people without a place, then fewest on an option they did not choose, then most first choices, …)
   is marked *Recommended*.
2. When answers (random entries included) are added or changed afterwards, earlier results are kept but marked **Outdated**,
   with the number of new or changed answers.
3. **View list** shows a result by option (who is in each option) or by person. **Adjust** changes it
   by hand; this creates a new result and keeps the original. The latest adjustment is then shown first, with the main
   publish button, until answers change or a result is published.
4. **Publish** (or **Close survey and publish** while it is open). The results page shows a frozen
   snapshot; later edits only appear after you publish again.

**Comparing with MATWA:** under **Advanced: compare with MATWA** on the same page you can copy or download the instance and its
legend, run it on the MATWA website yourself, and paste the result. The app never contacts MATWA. For *Greedy* and
*Generous*, MATWA should report the same number of people per choice. For *Cost-Optimal* only the average has to be the
same, and in every variant ties may fall differently.

Older versions let MATWA's web service calculate the allocation. Those results stay available and are marked
"MATWA: …", including the lottery-based *Stable* variants, which are no longer offered.

## Deployment (Cloudflare → Caddy → Docker)

Every **push to `main`** is deployed automatically once CI passes on that commit (version
`1.0.0-main.<run>.<sha>`, tagged as `v…`). Publishing a **GitHub release** (`v1.2.0`) deploys a named
version the same way. The release workflow:

1. builds the Docker image;
2. smoke-tests it;
3. pushes it to `ghcr.io/valentinherrmann/matwa_surveymatching`;
4. deploys it to the VPS over SSH.

The SSH key used for the deploy is locked to a single command, so it can do nothing else. On the
VPS, `deploy/deploy.sh` pulls the pinned version, restarts the container, and waits until
`/api/health` reports the new version. Database migrations run automatically at startup, after a
verified backup.

Every push to a **non-draft pull request** is deployed the same way to a separate **preview** stack on
the VPS (own image `matwa_surveymatching-preview`, directory, port, database, domain and deploy key);
see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#preview-stack-optional).

**→ Step-by-step setup (Cloudflare, VPS, Caddy, deploy key, GitHub secrets, first deploy):
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**

The guide also covers day-to-day operations: status, rollback, logs, and backups. Copy `/opt/matwa/data` off the server regularly. A daily snapshot is written to
`data/backups/`, but it lives on the same disk.

To build and run the image locally instead of pulling it:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Before running it, create `.env` from `.env.example` and the `data/` directory owned by uid 1000.

## Encryption at rest

Survey data is encrypted on the server with keys that only users hold. Someone with shell access to the
VPS can read the database, the uploaded files, the backups and the `.env`, but none of that decrypts a
survey.

| Key | Encrypts | Unlocked by |
|---|---|---|
| **Admin key** | everything below, plus codes, link keys and allocation labels | admin link token (`#t=…`) |
| **Survey key** | survey text, projects, survey-page files, name tags for "one submission per name" | survey link key (`#k=…`) + access code |
| **Results key** | published results, results-page files | results link key (`#k=…`), plus the results code in "code" mode |
| **Submission key pair** | each submission (name, comment, ranking) is sealed to the public key | private key: admin key only |
| **File key** (one per file) | file name, type and content | wrapped with the admin key, and with the survey and/or results key depending on visibility |

- **No key at rest:** a session cookie holds a random token. The database stores only a hash of a hash of
  it, plus the session's key wrapped with a key derived from the token. Codes are checked by trying to
  unwrap a key, so no code or code hash is stored. The admin token is checked the same way.
- **Students cannot read each other:** students hold the survey key, but submissions are sealed to the
  survey's public key, so only the admin can open them.
- **Link keys:** the part after `#` is never sent to the server in a URL, so it does not show up in
  Caddy or Cloudflare logs. The app sends it in the `X-Link-Key` header. Combining the link key with
  the code makes a weak, hand-picked code impossible to brute-force from a stolen database.
- **No recovery:** a lost admin link + PIN cannot be restored, not even by the operator. There is no
  `reset-admin` command, because it would let the operator take over surveys.
- **Leftovers:** SQLite runs with `secure_delete`, and the upgrade to encryption rewrites the database
  (`VACUUM`), so freed pages hold no old plaintext. Plaintext files and backups from before the upgrade
  are overwritten with zeros before they are deleted. This is best effort: SSDs (wear levelling),
  copy-on-write filesystems and disk snapshots can still hold old copies of those blocks.
- **Re-encryption:** **Settings → Admin access → Re-encrypt with new keys** replaces every key of a
  survey and re-encrypts all of its data and files. It issues a new admin link, PIN, survey link and
  results link. Use it if a link, a code or a copy of the server data may have leaked. Rotating a link
  or the admin credentials only re-wraps the existing keys, which stops the old link from working but
  does not help against someone who already holds a key.
- **Formats:** AES-256-GCM; scrypt for keys derived from codes; HKDF-SHA256 for keys derived from tokens;
  X25519 sealed boxes for submissions. Files are encrypted in 64 KiB chunks, so truncation and
  tampering are detected.

What is **not** encrypted: slugs, survey status, dates, time zone, rank limits, capacities, project and
file counts, file sizes and visibility, numeric allocation data (submission → project ids, statistics)
and timestamps.

**Limits.** This protects data at rest, including backups and copies of the disk. It does not protect
against an operator who actively attacks the running service: someone who changes the code or the
JavaScript sent to browsers, or reads the server's memory while a user is logged in, can capture data.
That is true of every web application in which the server renders the client.

**Surveys created before the upgrade** are encrypted automatically at the first start of the new
version. Links handed out earlier (without `#k=`) keep working, but behind them the data is protected
only by the access or results code, which the operator could see before the upgrade. **New survey
link** / **New results link** (or changing the code) ends the old links. The keys themselves were
derived during the upgrade from data that was stored in plaintext (the admin token hash and the
codes), so a database copy from before the upgrade can still unlock such a survey until it is
**re-encrypted with new keys**. The dashboard shows a warning for these surveys until then. Backups written before the upgrade contain plaintext. They are deleted
automatically `PLAINTEXT_BACKUP_GRACE_DAYS` (default 7) after the upgrade, or right away with
`docker compose exec app node dist/cli.js purge-plaintext-backups`. Off-site copies made before the
upgrade must be deleted by hand.

## Security and privacy notes

- **Admin token:** it travels in the URL **fragment** (`#t=…`), so it is never sent in requests or
  logged. The page removes it from the address bar right after reading it.
- **Student and results links:** they carry their key in the fragment (`#k=…`), sent only as a
  header. Without the full link, the access or results code alone does not open a survey.
- **PIN:** hashed with scrypt. The optional "admin link with PIN" puts it in the fragment (`&p=…`) too,
  so it is not sent in requests or logged either and is removed from the address bar the same way. Five wrong PINs lock the admin login for 15 minutes.
- **Sessions:** `__Host-` cookies (Secure, HttpOnly, SameSite=Strict), scoped per survey. Changing
  the access code, creating a new link or rotating credentials ends existing sessions.
- **CSRF:** all mutating requests must carry `Origin: PUBLIC_ORIGIN`.
- **Content Security Policy:** strict, with no inline scripts except the hashed bootstrap.
- **Markdown:** sanitized with DOMPurify. Images may come from any `https:` host (CSP `img-src`); each
  viewer's browser then contacts that host (no referrer is sent).
- **Uploaded files:** encrypted while they are uploaded, so not even the temp file holds plaintext.
  Each download is checked twice: by the access rules (admin; students only for survey-page files of
  visible projects; results viewers only after publishing, with the results link and code), and by
  cryptography, because only an allowed tier's key opens the file's key. Only real PDFs are displayed
  inline. Every other file is a sandboxed download, and Markdown is fetched as text and sanitized.
- **IP addresses:** stored only as an HMAC (used for quotas).
- **No third party in the matching:** allocations are calculated in the browser, and the CSP (`connect-src 'self'`) blocks
  fetch, XHR and WebSocket connections to other servers. It is no complete barrier: images may come from any `https:` host
  (see Markdown above), and Cloudflare's Turnstile script and frame are allowed.

## Development

Requirements: Node 22 and pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

`pnpm dev` starts the API on :3000 and Vite on :5173 (proxying `/api`). For local development, export these variables first:

```bash
export DATA_DIR=$PWD/data PUBLIC_ORIGIN=http://localhost:5173 CREATION_KEY=dev-creation-key COOKIE_SECURE=false
```

| Command | Purpose |
|---|---|
| `pnpm check` | lint + typecheck + unit/integration tests + build |
| `pnpm test` | all unit and API tests, including the migration suite |
| `pnpm test:e2e` | Playwright end-to-end tests against the production build (run `pnpm build` first) |
| `pnpm db:fixture` | generate the migration test fixture for a new schema version |

Layout:

- `packages/shared`: instance builder and result parser (MATWA's text format), zod schemas, name normalization.
- `server`: Hono API, SQLite, migrations, jobs.
- `web`: SvelteKit SPA.
- `e2e`: Playwright tests.
