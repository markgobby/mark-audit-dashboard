# Mark Gobby · Audit Dashboard

Static web app (GitHub Pages) + Supabase (Auth + Postgres with row-level security). No build step.

## Preview first (2 minutes)
Leave `js/config.js` blank and open the site: it runs in **demo mode** with sample audits, stored in that browser only. Any email signs in.

## Go live

### 1. Supabase
1. Create a project (free tier). Region: **Sydney (ap-southeast-2)**.
2. **SQL Editor** → paste `supabase/schema.sql` → Run. Safe to re-run.
3. **Authentication → Users → Add user → Create new user**: Mark's email + a password, tick **Auto Confirm User**.
4. **Authentication → Sign In / Providers → Email**: turn **off** "Allow new users to sign up". Only Mark's account can get in.
5. **Authentication → URL Configuration**: set Site URL to the Pages URL (needed for "Forgot password" emails).
6. **Project Settings → API**: copy the Project URL and the anon / publishable key into `js/config.js`.

On first sign-in the app creates Company A and Company P with the default templates.

### 2. GitHub Pages
1. New repo (must be **public** for free Pages; the data lives in Supabase behind login, the code holds no secrets).
2. Upload everything in this folder to the repo root.
3. **Settings → Pages → Deploy from branch → main / root**.
4. URL: `https://<user>.github.io/<repo>/`. On Mark's phone: Share → Add to Home Screen.

## Files
| Path | What |
|---|---|
| `index.html` | Shell |
| `css/app.css` | All styling (brand colours at the top) |
| `js/config.js` | Supabase URL + anon key |
| `js/store.js` | Data layer (Supabase or demo localStorage) |
| `js/app.js` | Everything else: dashboard, calendar, drawer, settings, archive |
| `supabase/schema.sql` | Tables, indexes, RLS |
| `assets/` | Logo, monogram, favicon, home-screen icon |

## Free-tier limits that matter
- **Supabase pauses a free project after 7 days with no activity.** Data is kept; un-pause from the dashboard. If Mark goes quiet over Christmas, expect it.
- **No automatic backups on free.** Settings → *Download backup (JSON)* once a month.
- **Auth emails** (password reset) use Supabase's built-in sender: a handful per hour. Fine for one user.
- Pages on a free account needs a public repo.
