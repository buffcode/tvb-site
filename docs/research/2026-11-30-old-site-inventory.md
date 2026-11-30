# Inventory of the old site tvbiefang1912.de

Date: 2026-11-30. Source: `wget` crawl of the live site over HTTP (154 HTML pages), plus 18 parent pages fetched one by one (172 in total).
Purpose: input for the new information architecture and content model. We do not migrate content.

> **Caveat:** everything here comes from a compromised server. Bank details, PDFs, outbound links and people
> are unverified until the club confirms them. Do not re-host the crawled PDFs; get clean originals from the club.
> This document names roles only, no personal data.

## Findings on the old system

- Joomla 4.4.14, template Cassiopeia, hosted at IONOS (217.160.0.230).
- Two domains serve the same site: `tvbiefang1912.de` and `tvbiefang.de` (with and without `www`).
- HTTPS is broken: the server ends the TLS handshake with `tlsv1 alert internal error`. The site works over HTTP only.
- **The site is compromised by cloaked SEO spam.** Googlebot receives a Thai slot-casino page of 171 KB
  (`lang="th-th"`, links to gambling domains). Normal visitors receive the club page of 14 KB.
  Google therefore indexes spam for the domain. Cleanup needs Google Search Console.
- reCAPTCHA (Google) on about 50 Joomla contact forms. The forms offer "send me a copy", which spammers can abuse as a mail relay.
- `/kalender` embeds Google Calendar with **1 club calendar and 8 imported feeds** (`@import.calendar.google.com`).
  These are most likely the nuLiga match schedules of the teams. Match dates were therefore automated.
- Results and tables are not embedded. Every team links out to `hnr-handball.liga.nu` (nuLiga, club 75064).
- There is no news section. The home page is one hard-coded announcement. Reports exist only as single articles below teams.

## Annotated sitemap

Legend: **K** keep as content type · **M** merge · **G** generate from data · **D** drop · ⚠ privacy or child-protection issue.

```
/ (Home)                              announcement Sparda-Cup 2026 only            → new home page with teasers
├─ Verein                             duplicate of home                            D
│  ├─ Prävention                      → see Prävention
│  ├─ Eintrittserklärung              fees per age group (2018), PDF forms         K page "Mitglied werden" + fee table
│  ├─ Downloadbereich                 ~10 PDFs in groups (forms, JHV 2026, statutes draft, photo consent, GDPR info)  K Document
│  ├─ Impressum                       club entity; cites outdated MDStV/TMG        K rewrite (DDG/MStV)
│  ├─ Datenschutz                     club's internal data-protection policy 2018, not a website privacy notice  M → PDF; new privacy notice needed
│  ├─ Vorstand                        intro, 2-year terms
│  │  ├─ Vorstandsaufgaben            generic BGB §27 text                          D
│  │  └─ Vorstandsmitglieder          role table: board, auditors, assessors, department heads, term end  G from Person/Role
│  ├─ Vereinsgründung                 long history 1912–1964; third-party copyright notice  M → "Geschichte", rewritten
│  ├─ 100 Jahre TV Biefang            calendar trivia 1912
│  │  ├─ Bericht zum 100-jährigen     article 2012                                  M → Geschichte (archive)
│  │  └─ Grußwort BIG                 greeting by local citizens' group 2012        D
│  ├─ Mitglieder-Info                 membership mail notice                        M → Mitglied werden
│  ├─ Vereinsheim                     clubhouse, rental enquiry                     K Venue
│  └─ weitere Abteilungen             overview text
│     ├─ Abteilungen                  list of 4 departments (Capoeira missing)      G from Department
│     ├─ Trainingszeiten              table: group, day, time, place, contact ⚠ private phones  G from training slots
│     ├─ Damenturnen                  overview
│     │  ├─ Turngruppe Weyen          group history since 1983 (~2013)              K Department + short history
│     │  └─ 30 Jahre Turngruppe       statistics ~2013 (also duplicated elsewhere)  D
│     │  (40 Jahre Turngruppe, 2023: handover to new leader)                        K News
│     ├─ Fußball (Hobby)              cup report 2014                               D (inactive?)
│     ├─ Alte Herren                  annual report 2015                            D (inactive?)
│     ├─ Tischtennis (Hobby)          Mon/Thu, team in Betriebssport league since 2024/25, "full"  K Department
│     └─ Capoeira                     Tue, "newly founded", undated                  K Department (confirm)
├─ Handball                           announcement Sparda-Cup 2026 only            → Department landing page
│  ├─ Handball allgemein              Wikipedia copies: rules, history, beach handball  D
│  ├─ Jugendturnier                   invitation 2026 (dates, fees, deadlines, age classes, camping)
│  │  ├─ Einladung                    event key data 2026                           K Event (per year)
│  │  ├─ Newsletter                   mail with subject ANMELDEN/ABMELDEN           M → mail alias
│  │  ├─ Turnierregeln                14 rules + PDF                                K Event document
│  │  ├─ Info                         camping rules, arrival, breakfast             M → Event
│  │  ├─ Teilnehmer                   clubs per age class, 104 teams                K Event participant list
│  │  ├─ Startzeiten                  schedule per day, format, team count          K Event schedule
│  │  ├─ Partner                      sponsor logos                                 K Sponsor (tournament partner)
│  │  ├─ Tickets                      "admission free"                              D
│  │  └─ Helferlisten                 intro, "opt out by mail" consent
│  │     └─ 6 lists (setup, grill, cake stall, cake donations, milkshake, waste) ⚠ real names  D → external sign-up tool
│  ├─ Jugend                          stub: "see homepage and social media"
│  │  ├─ Jugendhandball               stub                                          D
│  │  ├─ Jugendtrainer                coach matrix; contradicts team pages          G from Team
│  │  ├─ Altersklassen                age class → birth years 2025/26               G from season + age class
│  │  ├─ Jugendleitung                2 youth leaders                               G from Role
│  │  ├─ weibliche Jugend             contact stub
│  │  │  ├─ wA (Oberliga)             team page                                     K Team
│  │  │  ├─ wB (Regionalliga)         team page, photo caption ⚠ names of minors    K Team (no names)
│  │  │  │  ├─ Saisonvorbericht       preview ⚠ minors' names, previous clubs       K News (review step)
│  │  │  │  └─ Steckbriefe            empty player-profile page ⚠                   D (no youth profiles)
│  │  │  ├─ wC (Oberliga)             team page ⚠ names of minors                   K Team (no names)
│  │  │  ├─ wD, wE                    team pages                                     K Team
│  │  ├─ männliche Jugend             contact stub
│  │  │  ├─ Info                      league grouping 2021/22                       D
│  │  │  ├─ mA                        team page                                      K Team
│  │  │  ├─ mB (slug `mc2-jugend`)    content of 2024/25                            K Team (replace)
│  │  │  ├─ mC                        ⚠ names of minors, coach's private mobile     K Team (no names, no phone)
│  │  │  ├─ mD                        ⚠ names of minors                             K Team (no names)
│  │  │  └─ mE                        team page                                      K Team
│  │  └─ gemischte Jugend             contact stub
│  │     ├─ F-Jugend                  tournaments only                              K Team
│  │     ├─ Handball-Vorgruppe        "Quappenschmiede", no matches                  K Team
│  │     └─ KiGa-Liga                 no matches                                     K Team
│  ├─ Damen                           overview 2025/26 with leagues, contact
│  │  ├─ 1. Damen (Regionalliga)      team page, photo caption with names, 2 slots  K Team
│  │  │  └─ Saisonvorbericht          press-style preview                           K News
│  │  ├─ 2. Damen (Verbandsliga)      nuLiga link points to 24/25                   K Team
│  │  ├─ 3. Damen (Regionsoberliga)   team page                                      K Team
│  │  └─ 4. Damen (Regionsliga)       nuLiga link points to 23/24                   K Team
│  ├─ Herren                          overview 2025/26 with leagues
│  │  ├─ 1.–3. Herren                 team pages (3. Herren with squad caption)     K Team
│  ├─ Trainingsorte                   halls, field, clubhouse with addresses        K Venue
│  │  └─ Sporthalle Biefang           capacity, entrances, parking, directions      K Venue detail
│  ├─ Schiedsrichter                  Wikipedia / handballsr.de copies              M → one page "Schiedsrichter werden"
│  ├─ Kampfgericht                    Wikipedia copy                                D
│  └─ Downloadbereich                 duplicate of /download                        D
├─ Förderverein                       separate legal entity (own board, bank, charitable status)
│  ├─ Warum ein Förderverein          purpose: youth fund                           M → Förderverein page
│  ├─ Unsere Ziele                    ~120 youth players                            M → Förderverein page
│  ├─ Mitglied werden                 FAQ, donation receipts                        M → Förderverein page
│  ├─ Satzung                         "ask us", no document                         K Document (PDF)
│  ├─ Kontakt                         ⚠ private phones                              G from Role
│  └─ Impressum Förderverein          outdated law                                  M → one Impressum, two entities
├─ Sponsoren                          ~25 sponsor logos with links                  K Sponsor
├─ Prävention                         intro; "Qualitätsbündnis Sport NRW planned"
│  ├─ Konzept                         6 points: code of conduct, contacts, Ehrenkodex, extended criminal record certificate  K Page
│  ├─ Verhaltensregeln                code of conduct + PDF                         K Page + Document
│  └─ Ansprechpersonen                2 neutral contacts, confidential "Kummerkasten"  K Role; link from every page
├─ Spiele                             external link to nuLiga club schedule          K link
├─ Kalender                           Google Calendar: 1 club + 8 imported feeds    G from event data + nuLiga/ICS at build time
└─ Kontakte                           directory by topic with role mail aliases     G from Role
   └─ 47 Joomla contact records       categories: board 10, trainers 25 (2 pages), departments 3, functions 9
                                      fields: name, position, address, phone, mobile, contact form
                                      ⚠ ~20 private phones, ~5 home addresses; duplicates of the same person; empty placeholders
```

## Content types derived

- **Team:** name, gender (w/m/mixed), age class, season, league and group (optional, or "tournaments only"), coaches (references to roles), training slots (weekday, start, end, venue), nuLiga URL, photo with consent flag and alt text. No caption with names for youth teams.
- **Department:** name, description, leader (role), training slots, intake status ("full, please ask first").
- **Person / Role:** a role has a title, kind (board, trainer, department, function), term end, mail alias and optional team or department. A person can hold several roles. Private phone numbers and addresses only with documented consent.
- **Venue:** name, address, type (hall, field, clubhouse), directions, parking, notes.
- **News:** date, title, text, image, team or department tags.
- **Event:** title, date range, venue, age classes, fees and deadlines, schedule rows, participant lists, documents, sponsors, live-ticker link. One instance per year; `/jugendturnier` points to the current one.
- **Document:** title, group, file, year or version.
- **Sponsor:** name, logo, URL, level, tournament partner flag.
- **Fee table:** category, amount, period, extra fees.
- **Page:** free text for history, Förderverein, prevention, legal pages.
- **Match schedule (external):** fetched from nuLiga or ICS feeds at build time, not edited by hand.

Overviews (coaches, age classes with birth years, training times, contact directory, board) are generated from these types so that they cannot contradict each other.

## Child protection and privacy rules for the new site

1. No names of minors in photo captions, profiles or reports. The old site had captions with full names on wB, wC, mC and mD, and a "Steckbriefe" page for wB.
2. Youth photos only with a consent flag.
3. No private phone numbers or home addresses by default; role-based mail aliases instead.
4. Helper lists show fill status only, no names.
5. These are editorial rules. The MCP server passes them to the AI client as agent rules; the spec decides not to hard-wire them.

## Dynamic features and their replacement on a static site

| Feature | Replacement |
|---|---|
| ~50 contact forms with reCAPTCHA | `mailto:` with role aliases; one privacy-friendly form service only where needed (Kummerkasten, possibly anonymous) |
| Helper sign-ups | External sign-up tool or shared sheet; the site links to it |
| Newsletter by email subject | Mail to an alias; later a double-opt-in service if needed |
| Google Calendar (club + 8 nuLiga feeds) | Event list from content plus match dates from nuLiga/ICS, fetched by a scheduled rebuild; optional iCal export |
| Results and tables | Link to nuLiga (as before) |
| Live ticker | Link field on the event |

## Open points for the club

- Current status of Capoeira, Alte Herren, hobby football.
- Is the Förderverein still active, and who is its board?
- Status of the "Qualitätsbündnis Sport NRW" (prevention).
- Who receives which role mail alias?
- Which of the 8 calendar feeds are nuLiga team schedules, and is the club calendar still maintained?
