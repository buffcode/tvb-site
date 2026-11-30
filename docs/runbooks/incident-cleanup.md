# Runbook: incident cleanup of the old site (sub-project 0)

Status: **not started.** We have no access to the IONOS account, server or domains yet.
Start this runbook as soon as access is granted. It is independent of the rebuild.

## Situation (as of 2026-11-30)

- The old site runs Joomla 4.4.14 at IONOS (217.160.0.230).
- Both domains serve it: `tvbiefang1912.de` and `tvbiefang.de`, each with and without `www`.
- HTTPS is broken. The server ends the TLS handshake with `tlsv1 alert internal error`.
- **Cloaked SEO spam:** requests with a Googlebot user agent receive a Thai slot-casino page of 171 KB.
  Normal visitors receive the club page. Google indexes spam for the domain.
- About 50 Joomla contact forms offer "send me a copy". Spammers can abuse this as a mail relay.
- Details: `docs/research/2026-11-30-old-site-inventory.md`.

## Prerequisites

- Access to the IONOS customer account, or a person from the club board who has it.
- Access to the DNS settings of both domains.
- A Google account for Search Console that belongs to the club, not to a private person.
- The club board knows about the incident and agrees to take the site offline.

## Steps

### 1. Preserve evidence

1. Download the complete webspace by SFTP into an isolated directory. Never run anything from it.
2. Export the Joomla database.
3. Save the access and error logs of the last 90 days, if IONOS provides them.
4. Record the current DNS records of both domains.

### 2. Stop the spam

1. Replace the webspace content with a static holding page (club name, contact mail alias, note about the new site).
2. Deactivate PHP for the webspace, if IONOS allows it.
3. Verify with a Googlebot user agent that the spam is gone:
   `curl -A 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' http://www.tvbiefang1912.de/`
4. Repair HTTPS: order a new certificate in the IONOS account for all four host names.

### 3. Rotate credentials

Change all of these, in this order:

1. IONOS customer account password; enable two-factor authentication.
2. SFTP/SSH users of the webspace. Delete unknown users.
3. Database passwords.
4. All mailbox passwords on both domains. Check forwarding rules for unknown targets.
5. Joomla administrator accounts become irrelevant once Joomla is offline. Note in the incident record which accounts existed.

### 4. Check for unauthorized changes

1. DNS records: unknown subdomains, MX or TXT records.
2. IONOS account: unknown contracts, users, API keys, SSH keys.
3. Mail: unknown mailboxes, aliases, forwarding rules.

### 5. Clean up Google

1. Verify both domains in Google Search Console (DNS TXT record).
2. Check the "Security issues" and "Manual actions" reports.
3. Request removal of spam URLs. List indexed spam with `site:tvbiefang1912.de` in Google.
4. Request a review once the spam is gone.

### 6. Data protection

1. Analyze the preserved copy in step 1 for the entry point and for access to personal data.
   The database contains contact records and possibly form submissions.
2. The club board decides with this analysis whether a data breach under GDPR Art. 33 exists.
   If there is a risk for the people concerned, the club must report to the supervisory authority
   (LDI NRW) within 72 hours of becoming aware of it.
3. Document the decision, even if no report is necessary.

### 7. Hand over to the rebuild

- The holding page stays until the new site goes live (sub-project 3).
- Delete the preserved copy after the analysis and the retention period the club board sets.

## Done when

- Googlebot and normal visitors receive the same holding page on all four host names over HTTPS.
- All credentials in step 3 are changed and documented in the club's password store.
- Search Console shows no security issues.
- The data-protection decision is documented.
