# Nanak One

**One patient. One record. Every step.**

A patient-identity safety layer for Guru Nanak Ramgarhia Sikh Hospital, Nairobi.

Wrong-patient errors rarely come from missing data. They come from same and similar names (Mohammed Ahmed and Mohamed Ahmed on one ward), duplicate registrations, and records filed to the wrong patient at a handoff between registration, triage, the lab, the pharmacy and the ward. Nanak One sits **beside the hospital's HMIS**, which stays the system of record, and adds checks at exactly those points.

- **Identify.** One "Find patient" screen (scan a wristband, search by name or MRN, or type a ticket number), same-name alerts on ward boards and outpatient queues, a call script by full name and birth year, a waiting-room display that shows ticket numbers only (never names) in English and Kiswahili, a step where the patient confirms "Is this you?" / "Je, huyu ni wewe?" on screen, a start-of-shift pledge for clinical staff, and an identity check adapted to each patient: newborns through the mother, children through a guardian, adults by spoken name and date of birth, emergency patients through what is available. Wristband codes are signed, so a swapped or forged sticker is rejected.
- **Guard.** Before a medicine is given, a sample collected or a scan done, a deterministic check that the order fits the patient in front of the nurse. An insulin order that fits the other Mohamed is blocked; an order for a different patient is a hard stop.
- **One record.** Search before creating a registration, a review queue for records that arrive misspelt, a duplicate-registration queue, and a consistency sweep across stages with a one-click, reversible reassign.

**Flag, never merge.** Nothing is linked, merged or moved automatically. The system suggests; staff decide; every decision is audited and can be undone. Everything works on a closed network. Claude is optional, off by default, and only explains or summarises from pseudonymised data.

Full system document, with architecture and workflow diagrams: **[docs/SYSTEM.md](docs/SYSTEM.md)**.

## Presentation

- **Demo video (2 minutes, end to end): [docs/presentation/Nanak_One_demo.mp4](docs/presentation/Nanak_One_demo.mp4)**
- **Narrated presentation video (under 4 minutes: the demo first, then slides with voice): [docs/presentation/Nanak_One_presentation.mp4](docs/presentation/Nanak_One_presentation.mp4)**
- Presentation script (PDF): [docs/presentation/Nanak_One_script.pdf](docs/presentation/Nanak_One_script.pdf)
- **Presentation pack (summary, checks per patient group, Claude at every stage, script): [docs/presentation/README.md](docs/presentation/README.md)**
- Slides (9 pages, PDF): **[docs/presentation/Nanak_One_pitch.pdf](docs/presentation/Nanak_One_pitch.pdf)**
- Architecture on one page (PDF): **[docs/presentation/Nanak_One_architecture.pdf](docs/presentation/Nanak_One_architecture.pdf)**
- Each slide as an image: [docs/presentation/slides/](docs/presentation/slides/)

[![What Nanak One does at each handoff](docs/presentation/slides/slide-4.png)](docs/presentation/Nanak_One_pitch.pdf)

## Screenshots

Screenshots of the main screens are in [`docs/screenshots/`](docs/screenshots/). All data shown is synthetic.

## Quick start

Requirements: Docker Engine with the Compose plugin, and `openssl`.

```sh
cp .env.example .env
for v in POSTGRES_PASSWORD APP_DB_PASSWORD; do sed -i "s|^$v=.*|$v=$(openssl rand -hex 24)|" .env; done
for v in DATA_ENC_KEY BLIND_INDEX_KEY WRISTBAND_KEY; do sed -i "s|^$v=.*|$v=$(openssl rand -base64 32)|" .env; done
sed -i "s|^HMIS_HOOK_SECRET=.*|HMIS_HOOK_SECRET=$(openssl rand -hex 32)|" .env
sed -i "s|^APP_BASE_URL=.*|APP_BASE_URL=http://localhost:3000|" .env
sed -i "s|^SEED_DEMO=.*|SEED_DEMO=true|; s|^SEED_USER_PASSWORD=.*|SEED_USER_PASSWORD=$(openssl rand -hex 8)|" .env
docker compose up -d
```

Open http://localhost:3000. The app refuses to start while any placeholder from `.env.example` is left in `.env`, so it never runs on default secrets. For a server install (TLS, binding to the hospital network, backups, key rotation, upgrades), see [Operations in docs/SYSTEM.md](docs/SYSTEM.md#15-operations).

### Demo accounts (demo mode only)

With `SEED_DEMO=true`, the first start on an empty database loads a fictional population and the accounts `nurse.demo`, `doctor.demo`, `clerk.demo`, `lab.demo`, `admin.demo` and `auditor.demo`, all with the `SEED_USER_PASSWORD` you set. The sign-in page then offers one-click demo sign-in. Demo mode is for evaluation only: never enable it on a server that holds real patient data, and set `SEED_DEMO=false` with an empty `SEED_USER_PASSWORD` for real use.

### Optional: Claude

Set `AI_ENABLED=true` and `ANTHROPIC_API_KEY` in `.env` only after the hospital's management and data-protection lead approve it. With AI off (the default), no data leaves the server and every screen works.

### Development

```sh
npm ci
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev
npm test             # unit tests
npm run eval         # accuracy on the synthetic dataset
npx tsx scripts/benchmarks/run.ts   # public benchmarks
```

## Why not build on an existing platform

Nanak One is a safety layer, not another HMIS. We evaluated Medplum, OpenMRS 3/KenyaEMR, Bahmni, OpenEMR, HAPI FHIR, OpenCR and SanteMPI. They are excellent systems of record and registries, but none provides the parts that prevent wrong-patient harm at the bedside: same-name ward alerts, an identity check adapted to newborns, the elderly, disabled and emergency patients, and a deterministic guard that stops an order reaching the wrong patient. Building on them would have added a JVM, .NET or PHP stack and four to eight containers to a modest hospital server, and moved our core guarantees from database constraints into application code. Nanak One runs as two containers (Node and Postgres), stores FHIR-shaped data, and borrows proven matching ideas: Fellegi-Sunter match weights and term-frequency adjustment as explained by Splink, and OpenCR's human-reviewed decision bands.

## Accuracy at a glance

| Measure | Result |
|---|---|
| Wrong automatic links (synthetic data and both public benchmarks) | 0 |
| Synthetic hospital data, Strong or Possible: precision / recall | 0.9749 / 0.9893 |
| Duplicate registrations found (synthetic) | 44 of 44 |
| FEBRL dataset 3 with an ID number: precision / recall | 1.0000 / 0.8073 |

Full figures, method and limitations: [docs/SYSTEM.md, section 13](docs/SYSTEM.md#13-accuracy-and-evaluation) and [scripts/benchmarks/README.md](scripts/benchmarks/README.md).

## Status

The identifier policy (`src/lib/identity/policy.json`) and the guard's rule set (`src/lib/watchdog/kb.ts`) are demonstrations and must be validated by the hospital's clinical, pharmacy and data-protection leads before use with real patients. A data protection impact assessment should be completed first. All data in this repository is synthetic.

## Acknowledgements

- **Splink** (UK Ministry of Justice Analytical Services, MIT): its documentation of Fellegi-Sunter match weights and term-frequency adjustment shaped the matching engine, and its `fake_1000` dataset (MIT) is one of our benchmarks.
- **Febrl** (Peter Christen, Australian National University, Mozilla Public License 1.1): FEBRL dataset 3 is our second benchmark, obtained via the splink_datasets repository (MIT) and also distributed in the Python Record Linkage Toolkit (BSD 3-Clause). Licence and checksum notes are in `data/benchmarks/*/ATTRIBUTION.md`.
- **OpenCR** (IntraHealth International): the shape of its decision rules, a per-field algorithm and threshold with a human-review band and no automatic merge.
- **HL7 FHIR**: resource names and structure (Patient, Encounter, Observation, Condition, MedicationRequest, ServiceRequest, AllergyIntolerance, Provenance, AuditEvent) used to shape the data model, without a conformance claim. Kenyan identifier systems follow the public KenyaEMR client-registry flow, for reference only.
- **Libraries:** Next.js, React, PostgreSQL, postgres (postgres.js), Drizzle ORM, Zod, talisman (Jaro-Winkler), double-metaphone, @node-rs/argon2, qrcode, @zxing/browser, the Anthropic TypeScript SDK, @medplum/fhirtypes (types only), Fontsource fonts, Tailwind CSS, Vitest, Playwright, esbuild and tsx. Each is used under its own licence.

## Licence

Licence: Apache License 2.0, see [LICENSE](LICENSE).
