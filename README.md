# BARKOT CAFE app
Node 22, one Vercel function (api/index.js), static pages in public/, Neon Postgres (pg), signed-cookie sessions + CSRF.
URLs: / (menu), /cashier/, /admin/. Env: DATABASE_URL (Neon integration), SESSION_SECRET.
Run: npm i; node scripts/seed.js (schema+menu import+PINs -> ADMIN-CREDENTIALS.txt); vercel deploy --prod. Smoke test: node tests/smoke.js <url>
Menu re-parse: python3 scripts/parse-menu.py <unzipped docx dir>. Full docs deferred.
