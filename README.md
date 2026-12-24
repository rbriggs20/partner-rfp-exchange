# Partner RFP Exchange

Marketplace where requesters post RFPs and providers respond with proposals. A platform admin approves every new company.

- Front end: a single static page (`index.html`) hosted on GitHub Pages.
- Back end: Supabase (Postgres, auth with email verification, row-level security). The public anon key in `index.html` is safe to publish; access is enforced by row-level security.
- The first admin is the account that signs up with the configured admin email.
