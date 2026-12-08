# KeyVault Lookup — Delivery Checklist

- [x] **Lookup page:** Change the heading to “Find your ID number and Password here” and the prompt to “Enter your IC number here”; accept a 12-digit IC number and show its associated ID number and password.
- [x] **Admin access:** Provide an `/admin` page with sign-in using the supplied admin identity; keep admin credentials server-side rather than exposing them in browser code.
- [x] **Record management:** Let the signed-in admin add or update IC-number, ID-number, and password records and review/remove saved records; persist records in the managed database.
- [x] **Admin password visibility:** Provide per-record Reveal and Mask controls so the admin can deliberately display a saved password and hide it again; fetch the password only when requested.
- [x] **Security-conscious result:** Mask passwords by default on lookup results, allow an explicit reveal, and provide separate copy actions.
- [x] **Responsive delivery:** Preserve the approved Paper Keycard direction and responsive accessible layout; provide clear validation, loading, no-match, and error feedback.
