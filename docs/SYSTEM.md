# Nanak One: system document

**One patient. One record. Every step.**
A patient-identity safety layer for Guru Nanak Ramgarhia Sikh Hospital, Nairobi.

This document is for the hospital's IT team, clinical leads and data-protection lead. It describes the system as built in this repository. Every rule, threshold and permission below is taken from the source code; file references are given so each statement can be checked.

## Contents

1. [Overview](#1-overview)
2. [System context](#2-system-context)
3. [Containers and deployment](#3-containers-and-deployment)
4. [Identification by setting](#4-identification-by-setting)
5. [Main workflows](#5-main-workflows)
6. [Lifecycles](#6-lifecycles)
7. [Data model](#7-data-model)
8. [Matching engine](#8-matching-engine)
9. [Wrong-patient guard and consistency rules](#9-wrong-patient-guard-and-consistency-rules)
10. [Claude's role](#10-claudes-role)
11. [Roles and permissions](#11-roles-and-permissions)
12. [Privacy and security](#12-privacy-and-security)
13. [Accuracy and evaluation](#13-accuracy-and-evaluation)
14. [Integration with the HMIS](#14-integration-with-the-hmis)
15. [Operations](#15-operations)
16. [Implementation and sustainability](#16-implementation-and-sustainability)
17. [Limitations and roadmap](#17-limitations-and-roadmap)

---

## 1. Overview

### The problem

Wrong-patient errors rarely start with missing data. The hospital's HMIS already captures names, dates of birth, hospital numbers (MRN), national ID and SHA numbers. Errors happen at the handoffs between stages:

- **Same and similar names.** Two patients called Mohammed Ahmed and Mohamed Ahmed on the same ward, or two Mary Wanjiku in the same outpatient queue. Spelling variants (Mohammed, Muhammad, Mohamed) and name order (Wanjiku Mary vs Mary Wanjiku) make them easy to confuse.
- **Duplicate registrations.** The same person registered twice with a transposed MRN, a swapped day and month of birth, or a dropped middle name, so their history is split across two files.
- **Handoff errors.** A lab result, prescription or note filed to the wrong patient at triage, the lab, the pharmacy or the ward, which then follows that patient through every later step.

### What Nanak One is

Nanak One is a **safety layer beside the HMIS**, not a replacement for it. The HMIS stays the system of record. Nanak One receives what the HMIS already holds (registrations, admissions, lab, pharmacy, radiology, outpatient records and orders), and adds checks at the points where mix-ups happen.

Three principles hold everywhere:

| Principle | What it means in the code |
|---|---|
| **Flag, never merge** | No record is ever linked to a patient by the matching engine, and no patient file is ever merged, moved or deleted. Duplicate decisions are recorded as "same person" or "different people" for the HMIS records team. |
| **Staff decide** | Every link, rejection, undo, reassignment and flag resolution is a named staff action, written to an append-only audit log with a reason where one is required. Every decision can be undone. |
| **Works with no network and no AI** | Matching, identity checks, the wrong-patient guard and the consistency sweep are deterministic code that never calls Claude. Claude is optional, off by default, and only explains or summarises. |

### The three pillars

| Pillar | What staff see | Where in the code |
|---|---|---|
| **Identify** | One "Find patient" screen (scan, search or ticket number), same-name alerts on ward boards and queues, a call script and a waiting-room display for the outpatient queue, a patient-confirms step in English and Kiswahili, a start-of-shift pledge, an identity check adapted to the patient (newborn, child, adult, older adult, emergency, disability), signed wristband codes | `src/lib/identity`, `src/lib/matching/alerts.ts`, `src/lib/services/queues.ts`, `src/lib/crypto/wristband.ts` |
| **Guard** | Before a medicine is given, a sample collected or a scan done, a check that the order fits the patient in front of the nurse; a hard stop when it belongs to someone else | `src/lib/watchdog`, `src/lib/services/orders.ts` |
| **One record** | Search before creating a new registration, a review queue for records that arrive with a misspelt name, a duplicate-registration queue, a consistency sweep across stages with a one-click, reversible reassign, and a bedside summary built only from confirmed records | `src/lib/matching`, `src/lib/consistency`, `src/lib/services/links.ts`, `src/lib/summary` |

---

## 2. System context

```mermaid
flowchart LR
  subgraph HOSP["Hospital network"]
    direction LR
    N["Nurses"]
    D["Doctors"]
    C["Records clerks"]
    L["Lab staff"]
    A["Admin and auditor"]
    NO["Nanak One<br/>safety layer"]
    H["HMIS<br/>system of record"]
  end
  CL["Claude API<br/>optional, off by default"]
  N --> NO
  D --> NO
  C --> NO
  L --> NO
  A --> NO
  H -- "signed event hook<br/>and file imports" --> NO
  NO -- "allow, warn or hold" --> H
  NO -. "pseudonymised data only<br/>when AI_ENABLED=true" .-> CL
```

![System context](diagrams/01-system-context.svg)

- Staff use Nanak One in a browser on the hospital network. Each person signs in with their own account and role.
- The HMIS sends records in two ways: batch imports (CSV or JSON, `scripts/import.ts`, `POST /api/import`) and the signed event hook (`POST /api/hmis/events`, section 14), which answers each event with allow, warn or hold.
- Nanak One writes nothing back into the HMIS in this version.
- Claude is reached only from the server, only when the hospital sets `AI_ENABLED=true` and provides an API key, and only with pseudonymised data (section 10). With AI off, nothing leaves the server.

---

## 3. Containers and deployment

```mermaid
flowchart TB
  subgraph SERVER["Hospital server"]
    subgraph NET["Private Docker network"]
      APP["app container<br/>Next.js on Node 22<br/>non-root, read-only filesystem"]
      DB[("db container<br/>PostgreSQL 16<br/>no published port")]
    end
    VOL[("dbdata volume<br/>all patient data")]
    ENV["env file<br/>keys and passwords"]
  end
  BROWSER["Staff browsers"] -- "HTTPS via the hospital's<br/>reverse proxy" --> APP
  HMIS["HMIS"] -- "signed POST /api/hmis/events" --> APP
  APP --> DB
  DB --- VOL
  ENV -. "read at start" .-> APP
  APP -. "only if AI is enabled" .-> CLAUDE["Claude API"]
```

![Containers and deployment](diagrams/02-deployment.svg)

| Item | Detail (from `docker-compose.yml` and `Dockerfile`) |
|---|---|
| Containers | Two: `app` (multi-stage `node:22-alpine` build, Next.js standalone output) and `db` (`postgres:16-alpine`). No other services. |
| App hardening | Runs as UID 1000, `read_only: true` root filesystem with `tmpfs` for `/tmp` and the Next.js cache, `cap_drop: [ALL]`, `no-new-privileges`. |
| Network | The database publishes no port. The app is published on `${APP_BIND:-127.0.0.1}:${APP_PORT:-3000}`, so by default only the server itself can reach it; the hospital puts its TLS reverse proxy in front or sets `APP_BIND`. |
| Storage | One named volume, `dbdata`, holds all data. Photos are stored encrypted inside the database, not on disk. |
| Start-up | The entrypoint runs `check-env` (refuses to start on a missing, weak or placeholder secret), then database migrations, then the demo seed only when `SEED_DEMO=true` and the database is empty, then the server. |
| Health | `GET /api/health` returns only `{ "ok": true }` or `503`. Docker healthchecks use it for the app and `pg_isready` for the database. |
| Background work | Every 5 minutes (and after each import) the app runs the duplicate scan and the consistency sweep, single-flight under a Postgres advisory lock (`src/lib/services/sweep.ts`). |

**What never leaves the server:** names, MRNs, dates of birth, phone, national ID and SHA numbers, photos, guardians, bed and ward, staff names, free-text notes and the audit log. With AI off, nothing leaves at all. With AI on, only the pseudonymised payload described in section 10 is sent.

---

## 4. Identification by setting

Scanning is a shortcut, never a requirement: every flow also works by search. The aim is fewer steps for staff, not more.

| Setting | How the patient is found | How identity is confirmed | Tag |
|---|---|---|---|
| Outpatient (most visits) | Queue ticket from registration, or search | The patient says their full name and date of birth and staff type what they hear; staff compare the photo on file. Two checks. | None |
| Inpatient (ward) | Wristband scan, ward board, or search | Two checks before any medicine, sample or scan | The existing wristband; Nanak One's code on it is signed, so a swapped, reprinted or forged sticker is rejected |
| Newborn (under 28 days per `policy.json`) | Mother's wristband or mother's record | Mother's hospital number, plus a parent or guardian confirms | Baby band linked to the mother |
| Child | Guardian, queue ticket or search | The guardian states the child's name and date of birth; birth certificate number if available | None for outpatients |
| Unidentified emergency | Temporary alias at arrival | What is available (photo, belongings, relatives, a second staff member); an override with a reason is expected and reviewed later | Alias band |

### Find patient

One screen, **Find patient** (`/scan`), offers three ways in: scan a wristband, search by name or MRN (names in another order or spelling are found too), or type the number on an outpatient's ticket slip (roles with `queue.call`). Each one only finds the record; the identity check that follows confirms the person.

### The patient confirms

After the identity check passes, staff can turn the screen to the patient and tap **Ask the patient to confirm**. A large card shows the photo on file (when there is one), the first name and the birth year, and asks "Is this you?" / "Je, huyu ni wewe?" (for a child: "Is this your child?" / "Je, huyu ni mtoto wako?"). Where the device has a voice, the question can be read aloud in English or Kiswahili. If the patient answers no, the screen tells staff to stop and start the check again. This step adds the patient's own confirmation on top of the two checks; it does not replace them, and the answer stays on the device.

The wristband and the queue ticket only **find** the record. Neither counts as an identifier, and a bed number never counts either (`src/lib/identity/policy.json`, `neverCounts`). Staff never read the expected name or date of birth to the patient: the server compares what the patient says with the record.

### How the identity plan is chosen

`idPlan()` in `src/lib/identity/plan.ts` is pure and deterministic. It builds an ordered list of checks for one patient in one context.

```mermaid
flowchart TD
  S["Patient and context"] --> AGE{"Age band from<br/>date of birth"}
  AGE -- "under 3 months" --> NB["Newborn: mother's MRN,<br/>guardian, phone, second staff"]
  AGE -- "under 18" --> CH["Child: guardian, spoken name<br/>if 7 or older, phone, photo, ID"]
  AGE -- "18 to 64 or unknown" --> AD["Adult: spoken name and DOB,<br/>face check, ID, phone, photo"]
  AGE -- "65 and over" --> EL["Older adult: photo first,<br/>face check (stricter), ID"]
  NB --> FL["Apply flags: emergency, cannot speak,<br/>visual or hearing impairment,<br/>no ID"]
  CH --> FL
  AD --> FL
  EL --> FL
  FL --> AV["Drop methods with no data on file:<br/>no photo, phone, guardian, mother,<br/>ID number or face template"]
  AV --> REQ{"How many checks?"}
  REQ -- "medicine, sample, scan,<br/>registration, queue, emergency,<br/>or similar name nearby" --> TWO["Two checks"]
  REQ -- "opening a chart" --> ONE["One check"]
  TWO --> OV["Not enough methods: complete what<br/>is possible, then override with a reason"]
  ONE --> OV
```

![Identity plan selection](diagrams/03-identity-plan.svg)

| Step | Rule (from `plan.ts`) |
|---|---|
| Age band | Under 3 calendar months: newborn plan. (The identifier policy in `policy.json` defines its newborn group as under 28 days; the two cut-offs are being aligned.) Under 18: child. 18 to 64: adult. 65 and over: older adult. An unknown date of birth uses the adult plan and says so. |
| Newborn | Photo comparison, spoken name and ID document are excluded with a reason shown to staff. The face check is offered as advice only: its result is shown but never counts. |
| Child | Spoken name and date of birth excluded under age 7. The face check comes after the guardian, with a stricter match level. A birth certificate has no photo, so there is no ID card photo check. |
| Adult and older adult | Face check, then the ID document (with an optional ID card photo check). Older adults use a stricter match level. |
| Flags | `unconscious_or_emergency` switches to photo, ID found in belongings, a relative, and a second staff member, and marks an override as expected. `non_verbal`, `hearing_impairment` and `cognitive_impairment` remove the spoken check and put the guardian first. `visual_impairment` puts spoken checks first. `no_id` removes the ID document. In an emergency the face check comes first if the face can be read, then a second staff member. |
| Data on file | A method is removed if the data it needs is missing (no photo, phone, guardian, linked mother, ID number). The face check is listed as not available when there is no usable photo on file to compare with. |
| Number of checks | Two for every context except opening a chart, which needs one unless a patient with a similar name is nearby or it is an emergency. |
| Validity | A passed check lasts 15 minutes for opening a chart, registration and the queue, and 10 minutes for giving medicine, collecting a sample or imaging (`src/lib/services/identity.ts`). |
| Override | Always possible, always with a written reason, always audited. |

**Face check.** The face check runs on the hospital's own server with two open models from the OpenCV model zoo: YuNet for face detection (MIT licence) and SFace for face recognition (Apache-2.0). They run offline through ONNX Runtime; no picture leaves the server. Model files and checksums are listed in `models/face/SOURCES.md`, and the server refuses to load a file whose checksum does not match.

- Enrolment: when a photo is saved with consent, the server computes a 128-number face template from it and stores it encrypted. `npm run face:enrol` does the same for every photo on file and skips photos that have not changed. Staff can remove a photo and its face data from the Identity tab; this is recorded.
- Check: the browser takes three frames from the camera (no file upload). The server rejects a frame that is blurred, too small, turned away, has a weak detection or shows more than one face, and asks for a retake. Good frames are averaged, each with its mirror image, and compared with the template. The frames are discarded after the comparison; only the outcome and a coarse score band are recorded in the audit log.
- Outcomes: match, no match, or "not sure" between the two thresholds, which never counts as a match. Children, older adults and patients with a similar-named neighbour need a higher score. Newborn results are advice only.
- No liveness check: the models cannot tell a person from a photo, so staff watch the patient during capture (the step says so). The server refuses a capture that is the photo on file itself, a near-identical copy of it, or three frames that do not change (a still image), and records the attempt. Repeated no-matches for one patient raise a ward flag, and once a no-match is recorded a later match cannot pass the face step in the same check.
- Counting: a face match counts as one identifier and never on its own: a check is only verified if at least one other identifier also passes. A face that does not match fails the check.
- ID card photo: for adults with a photo ID, staff may capture the card. The largest face on the card is compared with the face just captured in the same check, or with the photo on file. The card image is never stored. The ID number and the card photo are separate facts: the document step passes only if the number matches and the card photo is not a mismatch.
- Accuracy: thresholds come from `src/lib/face/calibration.json`, set by `npm run face:eval` on synthetic faces with augmentation (brightness, contrast, rotation, crop, blur, JPEG compression, perspective). On that set, at the chosen thresholds, impostor pairs were accepted at or below 0.1 percent and genuine pairs were all accepted. These are synthetic faces where each genuine probe is derived from the enrolment photo itself, so the numbers are optimistic. They are not a substitute for validation on site, with consenting people and the hospital's own cameras and light, before anyone relies on the face check.

Iris, vein and fingerprint matching are not available (no hardware); the `BiometricAdapter` interface stays open for a certified engine.

The identifier policy (`src/lib/identity/policy.json`, version `idp1`) is data, not code. It is a demonstration policy and must be validated by the hospital's clinical and data-protection leads before real use.

---

## 5. Main workflows

### The outpatient (OPD) flow and where identity is checked

```mermaid
flowchart LR
  A[Arrival and registration<br/>OPD number, file retrieval] --> T[Triage<br/>BP, temperature, vitals]
  T --> W[Waiting area]
  W --> C[Consultation<br/>diagnosis]
  C --> L[Laboratory<br/>request form, tests]
  C --> P[Pharmacy<br/>prescription form]
  L --> C
  A -. search before create, identity plan, face and ID check, patient confirms .-> A
  W -. similar-name warning, call by ticket, arrival check .-> C
  C -. name alert, two identifiers before chart .-> C
  L -. guard before sample, results held until confirmed .-> L
  P -. wrong-patient guard before dispensing .-> P
```

| OPD step | Typical mix-up | Check in Nanak One |
|---|---|---|
| Arrival and registration | Wrong file retrieved for a same-name patient, or a duplicate file opened | Search before creating, "Expected today" for booked follow-ups, the identity plan for the patient's group, face and ID checks, the patient confirms it is them |
| Triage | Vitals entered on the wrong file; the wrong patient answers the call | Similar-name warning in the queue, call by ticket and room, arrival identity check, consistency checks on vitals |
| Consultation | The other patient's file is opened | Name alert on the chart, two identifiers before the chart opens, cited summary and profile |
| Laboratory | Sample labelled or result filed for the wrong patient | Guard before sample collection, results held as suggestions until confirmed, timeline and fit checks |
| Pharmacy | Medicine given to the wrong patient | Wrong-patient guard before dispensing (allergy, age, sex, better fit to a same-name patient); hold for high-severity flags |


### 5a. OPD queue call with similar names

```mermaid
sequenceDiagram
  actor Nurse
  participant UI as Queue screen
  participant API as Nanak One server
  participant DB as Database
  Nurse->>UI: Call next ticket
  UI->>API: POST /api/queues/{point}/call-next
  API->>DB: Lock the oldest waiting ticket and mark it called
  API->>DB: Compare its name with everyone else waiting today
  API->>DB: Write audit row queue.call
  API-->>UI: Call script plus similar names waiting
  UI-->>Nurse: Call by full name, birth year and ticket.<br/>Warning: 2 patients with similar names
  Nurse->>UI: Patient states name and date of birth
  UI->>API: POST /api/patients/{id}/verifications
  API-->>UI: Pass only if the spoken details match this record
```

![OPD queue call](diagrams/04-seq-opd-queue.svg)

A **waiting-room display** (`/display/{servicePoint}`, for a screen in the waiting area, signed in with a role that holds `queue.call`) shows the ticket being called and the next eight tickets, in English and Kiswahili, refreshed every 10 seconds. It shows **ticket numbers only, never names**, so a waiting room never sees who is being called.

The call script is "full name, born YEAR, ticket A012". Any other ticket waiting at the same service point with a name similarity of 0.80 or more is listed, and a second identifier becomes required (`src/lib/services/queues.ts`). Concurrent callers never get the same ticket (`FOR UPDATE SKIP LOCKED`).

### 5b. Medication round: the guard blocks a wrong-patient insulin order

```mermaid
sequenceDiagram
  actor Nurse
  participant UI as Order screen
  participant API as Nanak One server
  participant G as Guard rules
  participant DB as Database
  Nurse->>UI: Give insulin to bed 3
  UI->>API: Identity check for bed 3, two checks
  API->>DB: Store verification, valid 10 minutes
  UI->>API: POST /api/orders/{id}/check
  API->>DB: Load confirmed records of bed 3<br/>and of similar-name neighbours
  API->>G: evaluateOrder
  G-->>API: BLOCK: fits Mohamed Ahmed in bed 9 better<br/>type 2 diabetes and high HbA1c
  API->>DB: Store guard run and flags, audit order.check
  API-->>UI: Blocked, possible wrong patient
  alt Nurse stops
    Nurse->>UI: Withhold and escalate
  else Nurse has a clinical reason
    Nurse->>UI: Proceed with a written reason
    UI->>API: POST /api/orders/{id}/actions with override
    API->>DB: Re-check the chart has not changed,<br/>record override and action, audit
  end
```

![Medication round guard](diagrams/05-seq-medication-guard.svg)

The guard runs only on confirmed records. A `block` can be passed only with a written reason of at least 10 characters, by a role that holds `watchdog.override`. A `hard_stop` (the order belongs to another patient, or its patient is not confirmed) cannot be passed at all: the service refuses, and a database trigger on `order_actions` refuses again. A guard result is valid for 10 minutes and is re-checked against a hash of the chart before the action is recorded, so a stale check cannot be used. If AI is on, the nurse can ask Claude to explain the flag in plain words; the explanation never changes the verdict.

### 5c. A lab result arrives misspelt: suggested, confirmed, undone

```mermaid
sequenceDiagram
  participant HMIS
  participant API as Nanak One server
  participant M as Matching engine
  participant DB as Database
  actor Clerk as Records clerk
  HMIS->>API: Lab result for "Mohamed Ahmd"
  API->>DB: Store as a source record, not linked
  API->>M: Score against the patient index
  M-->>API: Candidates with points and reasons
  API->>DB: Save candidate links, status candidate
  Clerk->>API: Open review queue, compare side by side
  API-->>Clerk: Name sounds alike, DOB matches, MRN differs
  Clerk->>API: POST /api/links/{id}/confirm
  API->>DB: Status confirmed, audit link.confirm
  Note over DB: Result now appears in the chart and summary
  Clerk->>API: POST /api/links/{id}/undo with reason
  API->>DB: Status undone, new candidate re-queued,<br/>audit link.undo
```

![Lab result link and undo](diagrams/06-seq-lab-link.svg)

A source record can have at most one confirmed patient (partial unique index `one_confirmed_per_record`). Every decision carries an `expectedVersion`, so two clerks deciding the same link at once cannot overwrite each other. Undo takes the record out of the chart at once and puts the pair back in the queue.

### 5d. Registration: search before create

```mermaid
sequenceDiagram
  actor Clerk as Records clerk
  participant UI as Register screen
  participant API as Nanak One server
  participant M as Matching engine
  participant AI as Claude, optional
  Clerk->>UI: Enter name, DOB, sex, any identifiers
  UI->>API: POST /api/registrations/check
  API->>M: Score against every registered patient
  M-->>API: Likely existing, possibly existing, or new
  opt AI enabled and candidates found
    API->>AI: Ages, sexes, check outcomes, no names or numbers
    AI-->>API: Advice and the next identifier to ask for
  end
  API-->>UI: Candidates with matched evidence
  alt An existing file is this person
    Clerk->>UI: Use the existing file, no duplicate created
  else None is this person
    Clerk->>UI: Register in the HMIS as usual
  end
```

![Registration search before create](diagrams/07-seq-registration.svg)

The verdict is "likely existing" when the best candidate is Strong (60 points or more) and no second candidate is also Strong; "possibly existing" otherwise when any candidate scores 35 or more; and "new" when none does (`src/lib/matching/registration.ts`). Nanak One does not create the patient: registration stays in the HMIS.

### 5e. Consistency sweep, case review and reassign

```mermaid
sequenceDiagram
  participant SW as Background sweep
  participant R as Consistency rules
  participant DB as Database
  actor Doc as Doctor
  participant AI as Claude, optional
  SW->>DB: Every 5 minutes and after each import
  SW->>R: Check each patient's confirmed records
  R-->>SW: Insulin on Gurpreet Kaur, 71, with no diabetes.<br/>Gurpreet Kaur, 34, has a supporting record
  SW->>DB: Open flag, once per patient, rule and evidence
  Doc->>DB: Open flags inbox
  opt AI enabled
    Doc->>AI: Ask Claude to review the case
    AI-->>Doc: Cited recommendation and questions to ask
  end
  Doc->>DB: POST /api/links/{id}/reassign with reason
  Note over DB: One transaction: old link undone,<br/>link to the right patient confirmed,<br/>related flags resolved, audit rows written
```

![Consistency sweep and reassign](diagrams/08-seq-sweep-reassign.svg)

Reassign is a correction, not a merge: both steps are recorded in the audit log, and the new link can be undone like any other confirmed link. A registration record can never be moved off its own patient.

### 5f. HMIS event hook: allow, warn or hold

```mermaid
sequenceDiagram
  participant HMIS
  participant API as POST /api/hmis/events
  participant DB as Database
  participant R as Matching and consistency
  HMIS->>API: Event with timestamp and HMAC signature
  API->>API: Hook enabled, signature valid,<br/>timestamp within 5 minutes
  alt Bad or missing signature
    API-->>HMIS: 401
  end
  API->>DB: eventId seen before?
  alt Replay
    API-->>HMIS: First answer, replayed true
  end
  API->>DB: Store the record like any import, never linked
  API->>R: Does the record fit the patient named by MRN?<br/>Consistency rules on this record
  R-->>API: Flags with severity and action
  API->>DB: Save event and decision, audit hmis.event
  API-->>HMIS: allow, warn or hold, with flags
```

![HMIS event hook](diagrams/09-seq-hmis-hook.svg)

A high-severity flag at `lab`, `pharmacy` or `imaging`, or an event whose patient cannot be resolved at those touchpoints, returns `hold`. The full contract is in section 14.

### Outpatient visit flow (OPD)

One **visit** per patient per day moves through linked stage queues under **one ticket number** (for example A041) from registration to the end of the visit. Each stage has its own service point and room; staff see the queue for their stage by default (Outpatient queue in the sidebar) and switch stages with the tabs at the top.

| Stage | Service point | Room shown on the display | Works the queue |
|---|---|---|---|
| Registration | `REG` | Registration desk | Records clerk |
| Triage | `TRIAGE` | Triage desk 1 | Nurse |
| Consultation | `CONSULT-1`, `CONSULT-2`, `CONSULT-3` | Consultation room 1 to 3 | Doctor (their room is remembered) |
| Laboratory (optional, returns to Consultation) | `LAB` | Laboratory | Lab |
| Pharmacy | `PHARMACY` | Pharmacy window | Pharmacist |

```mermaid
flowchart LR
  R[Registration] --> T[Triage] --> C[Consultation room 1 to 3]
  C -->|tests| L[Laboratory] -->|results, same room| C
  C --> P[Pharmacy] --> D([Visit complete])
  C --> D
```

Each stage ticket moves through these states. Every change is audited in the same transaction.

```mermaid
stateDiagram-v2
  [*] --> waiting
  waiting --> called: Call next, or Call now with a reason
  called --> called: Recall (announce again) / Wrong person
  called --> waiting: Not here (3 places down)
  waiting --> missed: third Not here
  missed --> waiting: Return to queue
  called --> in_service: Arrived, identity check passed
  in_service --> served: Done, send to next stage
  waiting --> transferred: Transfer (reason)
  called --> left: Left without being seen
  waiting --> cancelled: Cancel visit (reason)
```

**Staff caller.** The current ticket shows the patient's photo, full name, year of birth, age and sex, the next action, time waited, priority and similar-name badges. Actions: Call next, Recall, Arrived: check identity (the identity check, then back to the queue), Not here, Wrong person, Done: send to the next stage (with the consultation room), Visit complete, Transfer, Left without being seen, Cancel visit, Pause and Resume. The call is spoken on the staff device and the waiting room display: a chime, then "Ticket A zero four one, consultation room 2" and "Tiketi A sifuri nne moja, chumba cha daktari namba mbili", with the device's own voices (works offline, silent when no voice exists, with a sound toggle).

**Public display.** `/display/<point>` for one room and `/display/OPD` for a shared waiting area show ticket numbers and rooms ("Ticket A041 > Consultation room 2"), never full names, ages or photos. A records clerk or administrator can set a point to show the ticket with the first name and surname initial ("A041: Mohammed A."); while any two patients waiting or called at that point have similar names, the display falls back to ticket only and staff see "Names hidden on the display: similar names waiting".

**Edge cases**

| Case | What happens | Recorded |
|---|---|---|
| Patient not there when called | "Not here" puts the ticket back 3 places down; after 3 calls it becomes Missed; "Return to queue" when they turn up | `queue.not_here`, `queue.missed`, `queue.return` |
| Wrong person comes forward | Identity check fails: the ticket returns to Called, the right patient is announced again, a flag is raised for the patient | `queue.identity_failed`, flag `QUEUE_WRONG_PERSON` |
| Clinical reason to call out of turn | "Call now" on a waiting ticket, reason required | `queue.skip` |
| Priority (emergency, pregnant, elderly 65+, disability, child under 5) | Ticket goes behind earlier priority tickets and ahead of everyone else, with a badge; age-based priorities must fit the date of birth on file | `visit.priority`, `visit.start` |
| Transfer to another room or stage | Same ticket number; a same-stage transfer keeps the original arrival time; reason required | `visit.transfer` |
| Left without being seen | Visit closed with the time | `visit.left` |
| Cancel visit | All open tickets close; reason required | `visit.cancel` |
| Pause or resume a point | Call next is blocked while paused; patients can still join; the display says the room is paused | `queue.pause`, `queue.resume` |
| Duplicate ticket | One active visit per patient per day (database constraint); a second start is refused with the existing ticket and stage | none (refused) |
| Day boundary | "Today" is the hospital timezone on the database connection; a visit from an earlier day cannot move on, and the patient can start a new visit today | none (refused) |
| Two staff press Call next together | Row locks with SKIP LOCKED: each gets a different ticket | `queue.call` |
| Stage out of order | Allowed only with a reason (for example Registration to Pharmacy for a repeat prescription) | `visit.advance` with the reason |
| Starting service without the identity check | Refused: "Done" needs the arrival check that passed after the last call | none (refused) |

**Time tracking.** Each stage ticket records arrival, call, identity confirmed (service start) and done. Wait is arrival to first call, service is start to done, stage time is arrival to done, turnaround is visit start to completion. Each queue page shows a live panel: waiting, median wait, longest wait (red above the point's target, default 30 minutes, editable), seen in the last hour and missed. The Visit tracker (`/visits`, staff and auditor; names hidden for the auditor) lists today's visits with the current stage, room, time in stage, total time and the stage history, filtered by stage, status, priority or ticket. Monitoring and insights has a "Flow and waiting times" section (median and 90th percentile wait per stage, bottleneck stage, hour-of-day load), also in the PDF report.

Code: `src/lib/flow/opd.ts` (rules), `src/lib/services/visits.ts` and `queues.ts` (services), `src/components/queue/` (UI), migrations `0013_opd_visit_flow.sql` and `0014_queue_display_mode.sql`. Demo data: `npm run demo:queue` (idempotent).

---

## 6. Lifecycles

### Record link

```mermaid
stateDiagram-v2
  [*] --> candidate: engine or staff suggests
  [*] --> confirmed: registration record, origin link
  candidate --> confirmed: staff confirms
  candidate --> rejected: staff rejects with reason
  confirmed --> undone: undo or reassign with reason
  rejected --> [*]
  undone --> [*]
  note right of undone
    Undo queues a new candidate row.
    Reassign confirms a link to the
    other patient in the same transaction.
  end note
```

![Record link lifecycle](diagrams/10-state-record-link.svg)

Rows are never deleted. Database checks enforce that a decided link has a decider and time, a rejected link has a reason, and an undone link has who undid it and why (`src/lib/db/migrations/0001_init.sql`). The only link created without a staff decision is the `origin` link between a registration record and the patient it registers, which reflects the HMIS's own registration rather than a matching guess.

### Consistency flag

```mermaid
stateDiagram-v2
  [*] --> open: sweep raises flag
  open --> acknowledged: staff acknowledge
  open --> resolved: resolved with reason
  open --> false_alarm: false alarm with reason
  acknowledged --> resolved: resolved with reason
  acknowledged --> false_alarm: false alarm with reason
  resolved --> [*]
  false_alarm --> [*]
  note right of resolved
    Reassigning the questioned record
    resolves its open flags automatically.
  end note
```

![Flag lifecycle](diagrams/11-state-flag.svg)

The same flag is never raised twice while it is open: a partial unique index keys open flags on patient, rule and an evidence hash. Resolving or marking a false alarm needs `flag.resolve` and a reason.

### Duplicate registration

```mermaid
stateDiagram-v2
  [*] --> candidate: duplicate scan proposes a pair
  candidate --> same_person: staff decide with reason
  candidate --> different_people: staff decide with reason
  same_person --> undone: undo with reason
  different_people --> undone: undo with reason
  undone --> [*]
```

![Duplicate lifecycle](diagrams/12-state-duplicate.svg)

"Same person" records a see-also link between the two files for the HMIS records team. Neither file is changed, moved or merged. Two temporary emergency aliases are never proposed as the same person.

---

## 7. Data model

Main tables only. Field names are from `src/lib/db/migrations/*.sql`; data is shaped after FHIR resources (Patient, Encounter, Observation, Condition, MedicationRequest, ServiceRequest, AuditEvent) without claiming conformance.

```mermaid
erDiagram
  PATIENTS ||--o{ RECORD_LINKS : "confirmed or candidate"
  SOURCE_RECORDS ||--o{ RECORD_LINKS : "linked by"
  SOURCE_RECORDS ||--o{ ORDERS : "carries"
  PATIENTS ||--o{ VERIFICATION_EVENTS : "checked by staff"
  ORDERS ||--o{ WATCHDOG_RUNS : "guarded by"
  WATCHDOG_RUNS ||--o{ WATCHDOG_FLAGS : "raises"
  ORDERS ||--o{ ORDER_ACTIONS : "acted on"
  PATIENTS ||--o{ CONSISTENCY_FLAGS : "flagged"
  PATIENTS ||--o{ DUPLICATE_CANDIDATES : "paired"
  PATIENTS ||--o{ QUEUE_TICKETS : "waits"
  SOURCE_RECORDS ||--o| HMIS_EVENTS : "arrived by"
  USERS ||--o{ AUDIT_LOG : "acts"
  PATIENTS {
    uuid id PK
    text mrn
    text names
    date dob
    bytea national_id_enc
    bytea national_id_bidx
  }
  SOURCE_RECORDS {
    uuid id PK
    text origin
    text origin_ref
    text raw_name
  }
  RECORD_LINKS {
    uuid id PK
    text status
    int score
    text band
    jsonb features
  }
  AUDIT_LOG {
    bigint id PK
    text action
    bytea prev_hash
    bytea hash
  }
```

![Data model](diagrams/13-er-data-model.svg)

| Table | Purpose |
|---|---|
| `patients` | The patient index, created from HMIS registration records. Phone, national ID and SHA number are stored encrypted, with a keyed blind index for exact matching. |
| `source_records` | Every record received from the HMIS, exactly as received, with normalised name and date of birth for matching. Clinical content goes to `observations`, `conditions`, `medications` and `notes`. |
| `record_links` | Links between a source record and a patient: `candidate`, `confirmed`, `rejected`, `undone`, with score, band, feature breakdown and engine version. |
| `orders`, `watchdog_runs`, `watchdog_flags`, `order_actions` | Orders, each guard run (verdict, rule versions, chart hash), its flags and overrides, and what was done at the bedside. Composite foreign keys tie each action to the order's own patient, a verification of that patient and a guard run for that patient. |
| `verification_events` | Each identity check: context, steps and outcomes, override reason, second staff member, validity. |
| `consistency_flags`, `duplicate_candidates`, `patient_links`, `case_reviews` | Sweep findings, duplicate proposals and decisions, see-also links, and stored Claude case reviews. |
| `queue_tickets`, `service_points`, `wristbands`, `patient_photos` | Outpatient queues, issued wristband serials (a reprint revokes the old code), encrypted photos. |
| `hmis_events` | Each hook event, its decision and the response returned, keyed by `event_id`. |
| `users`, `sessions`, `login_attempts`, `audit_log` | Accounts, server-side sessions (only a hash of the token is stored), login rate limiting, and the hash-chained audit log. |

---

## 8. Matching engine

`src/lib/matching`, engine version `m1`. Pure and deterministic, with no database or network access. It scores a record against a patient, or a patient against another patient, and returns **suggestions only**. It has no code path that links anything.

### Features and points (`score.ts`)

| Feature | Outcome | Points |
|---|---|---|
| National ID | same / different / missing on either side | +40 / -35 / 0 |
| SHA number | same / different / missing | +35 / -25 / 0 |
| Phone | same / different / missing | +12 / 0 / 0 (families often share one phone, so a match is weak and a difference is neutral) |
| Name similarity | 0.95 or more / 0.88 or more / 0.80 or more / below 0.80 | +28 / +18 / +8 / -20 |
| Names sound alike | every token of the shorter name has a phonetic match | +5 |
| Date of birth | same exact date | +22 |
| | day and month swapped | +12 |
| | same month and year (exact dates) | +8 |
| | same year, or within one year when either date is estimated | +5 |
| | birth years more than 2 years apart | -25 |
| Sex | same / different / not recorded | +3 / -12 / 0 |
| MRN (patient-to-patient only, `duplicates.ts`) | same / two digits swapped / one character different | +40 / +15 / +10, the last two only when name or date of birth also agree |

The total is clamped to 0 to 100. **Strong** is 60 or more; **Possible** is 35 to 59; below 35 nothing is suggested. Name and date of birth alone reach at most 55 (58 with sex), so a name-only match is never Strong and always goes to a person with an identifier to check.

### Name similarity (`normalize.ts`, `similarity.ts`)

- Names are lower-cased, stripped of accents and honorifics (Mr, Mrs, Dr, Mzee, Mama, Baba and others), and split into tokens in any order. "Baby of" and "B/O" are recognised.
- A small, auditable variant map treats spellings of the same name as equal (Mohammed, Muhammad, Mohamad and Mohd as Mohamed; Ahmad as Ahmed; Fatma as Fatuma).
- A list of distinct look-alike pairs (Wanjiku and Wanjiru, Atieno and Achieng, Kevin and Kelvin, Gurpreet and Harpreet) caps their similarity so they are not treated as the same name when linking. For ward alerts the cap is lifted, because these are exactly the names staff confuse.
- Tokens are compared with Jaro-Winkler and Double Metaphone, paired one to one, and combined into a weighted score.

### Rarity weighting

Agreement on a common name carries less information than agreement on a rare one. Tokens such as Singh, Kaur, Mohamed, Ali, Otieno, Wanjiku, Kamau and Mary have weight 0.4 instead of 1, and any token found in more than 3% of the index (and at least 3 rows) is weighted the same way. This follows the Fellegi-Sunter idea of term-frequency adjustment. Two "Kaur" patients with different given names therefore do not trigger a false match.

### Conflicts

| Conflict | When | Effect |
|---|---|---|
| `same_name_different_id` | Names agree (0.88 or more) but national ID or SHA number differ | Shown to the reviewer; the ID penalty usually keeps the score low |
| `same_id_different_name` | Same ID number but no name token in common | No suggestion at all: likely a guardian's ID or a data-entry error |
| `sex_mismatch` | Recorded sexes differ | Shown; -12 points |
| `dob_far` | Birth years more than 2 apart | Shown; -25 points |

### Why nothing auto-links

A wrong link moves one patient's results, allergies or medicines into another patient's chart, which is the harm this system exists to prevent. So the engine only proposes, a named person decides with the evidence on screen, and every decision can be undone. The evaluation scripts assert this: `wrongAutomaticLinks` is 0 by construction, and the benchmark script throws if any result carries a link decision.

### Same-name alerts

Ward boards and queues group patients whose names could be confused (`alerts.ts`): the same name after spelling variants ("same name"), or a similarity of 0.85 or more, a full phonetic match on names of two or more tokens, or a near-identical spelling of 0.90 or more ("sounds alike"). Each patient in a group is marked "NAME ALERT 1 of 2" and the fields that differ are emphasised.

---

## 9. Wrong-patient guard and consistency rules

### Wrong-patient guard (`src/lib/watchdog`, engine `w1`, rule set `kb1`)

Runs before an order is acted on, using only confirmed records of the patient who was just identified, the order's own patient, and nearby patients with similar names.

| Rule | Severity | Fires when |
|---|---|---|
| `IDENTITY_UNRESOLVED` | Hard stop | The order's source record is not yet linked to a confirmed patient |
| `PATIENT_MISMATCH` | Hard stop | The order belongs to a different patient from the one just identified |
| `ALLERGY` | Block | The patient has a confirmed allergy to the drug's class |
| `SEX` | Block | The order is only used for the other sex (for example PSA, obstetric ultrasound) |
| `AGE` | Block | The patient is below or above the order's age limit |
| `DUPLICATE` | Block | The same order was already given, collected or done within its minimum interval |
| `BETTER_FIT_OTHER` | Block | A nearby similar-name patient fits the order clearly better (by at least 3 fit points, or the name written on the order is closer to theirs) |
| `NO_INDICATION` | Warn | No confirmed diagnosis or lab result supports the order |

A fit score is built from confirmed facts: a matching diagnosis (+3), a matching lab result (+2), an existing prescription of the same drug (+1), and -5 for a violation. Verdicts: `pass`, `warn` (staff confirm they read it), `block` (proceed only with a written reason), `hard_stop` (cannot proceed).

The rule set covers 32 orders (20 medicines, 8 lab tests, 4 imaging studies), including insulin, metformin, antimalarials, antibiotics, anticoagulants, oxytocin, blood transfusion, HbA1c, malaria RDT, PSA, hCG, chest X-ray, obstetric ultrasound, CT head and mammogram. **It is a demonstration rule set, not clinical guidance, and must be reviewed by the hospital's clinicians and pharmacists before real use** (`src/lib/watchdog/kb.ts`).

### Consistency sweep (`src/lib/consistency`, version `c2`)

Runs over each patient's confirmed records across stages. Flags go to a human inbox; nothing is changed automatically.

| Rule | Severity | Fires when |
|---|---|---|
| `SEX_CONFLICT` | High | Records disagree on sex, or a sex-specific result, diagnosis or medicine is on a patient of the other sex |
| `AGE_CONFLICT` | High or medium | A medicine below its age limit, a pregnancy record or positive test at an implausible age, or an age-inappropriate lab result |
| `DX_RX_MISMATCH` | High if a similar-name patient has a supporting record, otherwise medium | An active medicine has no confirmed diagnosis or lab result supporting it |
| `BLOODGROUP_CONFLICT` | High | Two different blood groups are recorded |
| `ALLERGY_DISPENSED` | High | A drug is dispensed or active despite a confirmed allergy to its class |
| `TIMELINE` | High or medium | A record dated before birth, a result before its sample was collected, or a result dated in the future |
| `DOSE_AGE` | High or medium | An adult dose for a child, or a child's dose for an adult |
| `NOTE_SEX` | Medium | A clinical note mentions pregnancy or prostate terms that do not fit the recorded sex |
| `RX_NOT_ORDERED` | Medium | A medicine was dispensed with no order (off by default: many pharmacy feeds carry no orders) |
| `TRIAGE_DX_CONFLICT` | Low | The triage complaint does not fit the recorded diagnosis |
| `ORDER_WITHOUT_RESULT` | Low | A lab or imaging order has had no result for 24 hours |
| `LAB_WITHOUT_ORDER` | Low | A lab result has no matching order (off by default) |
| `POLICY_VIOLATION` | From the identifier policy | For example, a national ID recorded for a minor, which is usually a guardian's |

Every flag carries the touchpoint it came from, the patient it more likely belongs to (when another patient fits better), and a recommended action: `hold` for a high-severity flag at lab, pharmacy or imaging; `ask_identifier` when another patient may own the record; otherwise `review` or, for low severity, `warn`. Where relevant it also names the next identifier to ask for, from the identifier policy for that patient's age group.

---

## 10. Claude's role

Claude is optional. It is **off unless the hospital sets `AI_ENABLED=true` and an `ANTHROPIC_API_KEY`**; the app refuses to start if AI is enabled without a key. The default model is `claude-haiku-5-5`; `claude-sonnet-5-5` is the only alternative accepted. With AI off, every screen works and shows the deterministic view.

| Claude does | Where |
|---|---|
| Writes a bedside narrative from confirmed records, every sentence citing its source records, labelled as a draft | `src/lib/ai/summary.ts` |
| Explains in plain words why a guard flag fired | `src/lib/ai/explainFlag.ts` |
| Reviews a duplicate pair or a consistency flag: a recommendation (same person, different people, record misattributed, needs more information), cited reasons, and questions staff can ask the patient | `src/lib/ai/caseReview.ts` |
| Advises at registration which candidate is likely and the next identifier to ask for | `src/lib/ai/registration.ts` |

| Claude never | How it is enforced |
|---|---|
| Links, merges, rejects or reassigns anything | AI code has no write path to links, duplicates or flags; it returns text only |
| Changes a guard verdict, severity or flag | The guard, matching and consistency modules do not import the AI module |
| Tells staff to proceed | Explanations containing decision language ("safe to", "ignore", "proceed", "override", "false alarm") are discarded |
| Suggests merging | Case reviews and advice mentioning merging are discarded |

**Data sent (pseudonymised).** `src/lib/ai/pseudonymise.ts` builds the only payload that may leave the server: patient labels ("Patient A"), age in years, sex, and records as aliases (R1, R2) with source type, day offset from today, and structured observations, conditions and medicines. Never sent: names, MRN, date of birth, phone, national ID or SHA number, guardians, photos, ward, bed, staff names, free-text notes, record titles or source references. Structured text is scrubbed of anything that looks like an identifier. The alias-to-record map stays on the server. Registration advice receives only ages, sex, the identifiers already taken and the outcome of each check, with names and numbers removed.

**Validation and fallback.** Output must match a strict schema. Any citation to an unknown alias rejects the whole answer. Sentences without a citation, or with a number not present in their cited records, are dropped; if more than a quarter are dropped the answer is rejected. Timeouts are 20 seconds; an answer that is not valid for the schema is retried once. Any failure (disabled, timeout, refusal, rate limit, validation) returns a fallback and staff see the deterministic view. Record contents are passed as data, and system prompts tell the model they are not instructions. Logs record only metadata (kind, outcome, model, latency, token counts), never prompts, responses or record content.

**Data transfer.** When AI is enabled, the pseudonymised payload is processed by the Claude API outside the hospital and outside Kenya. The hospital should make this decision through its own data-protection review (section 12).

---

## 11. Roles and permissions

From `src/lib/contracts/permissions.ts`. Anything not listed is denied. Every API route calls a single guard that rejects an unauthenticated request with 401 and a missing permission with 403 before any business logic runs, and records denied attempts in the audit log (`src/lib/rbac/guard.ts`). Services re-check the permission.

| Permission | Nurse | Doctor | Records clerk | Lab | Pharmacist | Admin | Auditor |
|---|---|---|---|---|---|---|---|
| `ward.view` | Yes | Yes | Yes |  |  |  |  |
| `patient.search` | Yes | Yes | Yes | Yes | Yes |  |  |
| `identity.verify` | Yes | Yes | Yes | Yes | Yes |  |  |
| `identity.override` | Yes | Yes | Yes |  |  |  |  |
| `identity.profile.edit` | Yes | Yes | Yes |  |  |  |  |
| `photo.view` | Yes | Yes | Yes | Yes | Yes |  |  |
| `photo.capture` | Yes |  | Yes |  |  |  |  |
| `wristband.issue` | Yes |  | Yes |  |  |  |  |
| `summary.view` | Yes | Yes |  |  |  |  |  |
| `identifiers.reveal` |  | Yes | Yes |  |  |  |  |
| `link.suggest` | Yes | Yes | Yes | Yes |  |  |  |
| `link.decide` |  | Yes | Yes |  |  |  |  |
| `link.undo` |  | Yes | Yes |  |  |  |  |
| `order.view` | Yes | Yes |  | Yes | Yes |  |  |
| `order.act.medication` | Yes | Yes |  |  | Yes |  |  |
| `order.act.lab` | Yes | Yes |  | Yes |  |  |  |
| `order.act.imaging` |  | Yes |  | Yes |  |  |  |
| `watchdog.override` | Yes | Yes |  | Yes |  |  |  |
| `watchdog.review` |  | Yes |  |  |  |  | Yes |
| `summary.generate_ai` | Yes | Yes |  |  |  |  |  |
| `ai.explain` | Yes | Yes |  |  |  |  |  |
| `import.run` |  |  | Yes |  |  | Yes |  |
| `audit.view` |  |  |  |  |  | Yes | Yes |
| `users.manage` |  |  |  |  |  | Yes |  |
| `duplicate.decide` |  | Yes | Yes |  |  |  |  |
| `flag.view` | Yes | Yes | Yes | Yes | Yes |  |  |
| `flag.resolve` |  | Yes | Yes |  |  |  |  |
| `queue.call` | Yes | Yes | Yes | Yes | Yes |  |  |
| `case_review.run` |  | Yes | Yes |  |  |  |  |
| `impact.view` |  | Yes | Yes |  |  | Yes | Yes |
| `admission.transfer` | Yes | Yes | Yes |  |  |  |  |
| `admission.discharge` |  | Yes |  |  |  |  |  |
| `monitoring.view` |  | Yes | Yes |  |  | Yes | Yes |
| `note.view` | Yes | Yes |  |  |  |  |  |
| `note.write` | Yes | Yes |  |  |  |  |  |
| `visit.view` | Yes | Yes | Yes | Yes | Yes |  | Yes |

Admin has no clinical access, by design. Reassigning a record needs both `link.decide` and `link.undo`. Acting on an order also needs a current identity check of that patient by the same user.

---

## 12. Privacy and security

Written for the hospital's IT and data-protection lead. It describes the controls in this release.

### Data held

| Data | Storage |
|---|---|
| Phone, national ID and SHA number | AES-256-GCM, a random IV per value, the field purpose bound as additional authenticated data so a value cannot be moved between columns. A separate HMAC-SHA256 blind index (its own key) allows exact matching without decrypting. Shown masked; revealing the full value needs `identifiers.reveal` and is audited. |
| Patient photos | AES-256-GCM with a key derived from the data key for photos only; JPEG or PNG only, at most 300 KB, stored in the database. Never sent to third parties, never logged. |
| Names, date of birth, clinical records | Stored in the database without field encryption, because ward boards, matching and the guard need them. Protect them with disk and backup encryption on the server. |
| Passwords | Argon2id (19 MiB memory, 2 iterations). Unknown users take as long to reject as wrong passwords. |
| Sessions | A random 32-byte token in an HttpOnly, SameSite=Lax cookie (`__Host-` prefixed and Secure by default); only its SHA-256 is stored. 30-minute idle timeout and 12-hour absolute limit; the screen also locks when idle. |
| Audit log | Append-only: a database trigger rejects update, delete and truncate, and the application's database role has those rights revoked. Each row stores the hash of the previous row, so tampering is detectable; `GET /api/audit/verify` checks the chain. Rows record actor, role, action, entity, patient and request ID. |

### Controls

| Area | Control |
|---|---|
| Start-up | The app refuses to start, logging variable names only, if a required secret is missing, too short, a placeholder, or reused (the data, blind-index and wristband keys must all differ, the two database passwords must differ, the HMIS secret must differ from all of them and be at least 32 characters when the hook is on). |
| Database access | Migrations run as the owner role; the app runs as a separate role with only the rights it needs. |
| Authentication | Per-account lockout after 10 failures for 15 minutes; rate limits per username and address, and per address; failures and lockouts audited. |
| Authorisation | Single fail-closed guard on every route (section 11). |
| Cross-site requests | Every state-changing API call must come from the app's own origin; the HMIS hook uses its signature instead. |
| Browser | Content Security Policy with a per-request nonce, `frame-ancestors 'none'`, `nosniff`, `no-referrer`, `Cache-Control: no-store` on every response (a shared ward PC's back button does not show the last chart), camera allowed only for this site. |
| Wristbands | QR payload `NO1.<MRN>.<MAC>`, an HMAC with its own key over the MRN and the band's server-held serial. Verified on the server in constant time. A reprint revokes the old code. Scanned text is never rendered as HTML. Camera decoding uses the browser's BarcodeDetector or ZXing. |
| Service integration | HMAC-SHA256 signature with its own secret, constant-time comparison, 5-minute window, idempotent event IDs (section 14). |
| Logs | Request IDs and metadata; no prompts, responses or record content from the AI module; generic error messages. |

### Kenya Data Protection Act 2019

Nanak One **supports** the hospital in meeting its obligations under the Act. Compliance depends on how the hospital deploys and operates it.

| Topic | How the system supports it |
|---|---|
| Data minimisation and purpose (s.25) | Identifiers masked by default; no analytics or third-party calls; the optional AI payload is pseudonymised and minimal. |
| Privacy by design and by default (s.41) | AI off by default, encryption of identifiers and photos, role-based access, closed-network operation. |
| Security of processing (s.41) | The controls above. |
| Accountability and access requests (s.26) | The audit log records who viewed or changed what, and why. |
| Rectification (s.40) | Undo and reassign correct a misfiled record with a full trail, without deleting anything. |
| Impact assessment (s.31) | A DPIA should be completed before use with real patient data; this document is an input. |
| Transfer outside Kenya (s.48 to s.50) | Only relevant if AI is enabled; the hospital decides after its own review. |

The Digital Health Act 2023 also applies to health information systems; the hospital should review it alongside this document. All data in this repository and the demo is synthetic.

---

## 13. Accuracy and evaluation

All figures below are real output of the evaluation scripts, not estimates.

### Synthetic hospital data (`data/eval/latest.json`, `npm run eval`)

A fictional population of 300 patients and 1,051 records with planted errors: spelling variants, name-order swaps, day and month swaps, transposed MRNs, dropped middle names, missing fields, same-name pairs, twins, a child registered with a guardian's ID, emergency aliases and cross-stage errors.

| Measure | Result |
|---|---|
| Records evaluated (with a true owner) | 751 (748) |
| Strong band: precision / recall | 0.9986 / 0.7567 (705 suggestions, 704 correct) |
| Strong or Possible: precision / recall / F1 | 0.9749 / 0.9893 / 0.982 |
| Top-1 suggestion is the right patient | 0.9892 |
| Strong suggestions to the wrong patient | 1 |
| **Wrong automatic links** | **0** (no code path links automatically) |
| Records with missing fields still suggested | 17 of 20 (0.85) |
| Duplicate registrations found | 44 of 44 labelled pairs, precision 1.0 (exact, spelling, order swap, DOB swap, MRN transposed, middle name dropped) |
| Same-name pairs wrongly proposed as duplicates | 0 of 6 |
| Wrong-patient guard: planted cases caught | 7 of 7; 0 unexpected blocks on 51 other orders |
| Consistency sweep: planted errors caught | 11 of 11 rules; 0 unexpected flags |

These data were generated with known error patterns, so they show the system catches those patterns; they do not measure accuracy on real hospital data.

### Public benchmarks (`scripts/benchmarks/README.md`)

| Dataset | Licence | Records / true pairs |
|---|---|---|
| `fake_1000`, Splink built-in dataset | MIT (MoJ Analytical Services) | 1,000 / 2,031 |
| FEBRL dataset 3 | Febrl: MPL 1.1; redistributed under BSD 3-Clause and MIT | 5,000 / 6,538 |

| Dataset | Fields used | Band | Precision | Recall | F1 |
|---|---|---|---|---|---|
| fake_1000 | name, DOB | Possible or Strong | 1.0000 | 0.3801 | 0.5508 |
| fake_1000 | + email as contact | Possible or Strong | 1.0000 | 0.4584 | 0.6286 |
| febrl3 | name, DOB | Possible or Strong | 0.9995 | 0.6660 | 0.7993 |
| febrl3 | + ID number | Strong | 1.0000 | 0.6176 | 0.7636 |
| febrl3 | + ID number | Possible or Strong | 1.0000 | 0.8073 | 0.8934 |

Across about 13 million scored pairs, the engine proposed 2 wrong pairs, both in the Possible band (a person reviews those) and no wrong Strong pair. Automatic links: 0 in every run.

**Limitations, stated plainly.**
- Recall is the weak side. fake_1000 duplicates often change the birth year and use English nicknames, which the engine has no table for; FEBRL corrupts ID numbers, and a different ID counts heavily against a match by design.
- Neither dataset has sex, phone, SHA number, MRN or alternative names, and names are UK and Australian, so the Kenyan variant map and common-name weights are barely exercised.
- Both are synthetic with their own error models. Thresholds were not tuned to them.
- Pairwise metrics weigh large clusters more heavily.

The in-app **Safety impact** page (`/impact`) shows live counts (blocks, checks, links confirmed, duplicates and flags) together with these accuracy figures.

The **Monitoring and insights** page (`/monitoring`) maps every guard block, consistency flag, failed identity or face check, duplicate pair and undone link onto the patient's handoffs H1 to H13 (registration to discharge), with rates per 100 outpatient visits or admissions, causes, detection method, time to decision, a patient journey grid by hospital number tail, a rule-based "Where to act" panel, an optional Claude summary that receives aggregated numbers only, and CSV and PDF exports without patient-level data. `npm run demo:history` adds 30 days of synthetic, tagged history (patients `DEMO-H...`) and a SIMULATED before and after baseline (`data/monitoring/baseline.json`).

---

## 14. Integration with the HMIS

### Event hook (`POST /api/hmis/events`)

Lets the HMIS ask, at any touchpoint, whether it is safe to continue. Off by default (`HMIS_HOOK_ENABLED=false`; the route returns 404). Service to service, never a user session.

**Authentication.** The HMIS signs every request with its own secret, `HMIS_HOOK_SECRET` (at least 32 characters, used for nothing else):

```
X-RR-Timestamp: <unix seconds>
X-RR-Signature: sha256=<hex HMAC-SHA256(HMIS_HOOK_SECRET, "<timestamp>.<raw request body>")>
Content-Type: application/json
```

A missing or malformed signature, a timestamp more than 5 minutes off, or a wrong signature returns `401` before the body is parsed. The same `eventId` sent again returns the first answer with `"replayed": true`.

**Request.**

```json
{
  "eventId": "hmis-2026-11-29-000123",
  "touchpoint": "lab",
  "occurredAt": "2026-11-29T08:10:00+03:00",
  "patientMrn": "DEMO-000233",
  "record": {
    "origin": "lab", "originRef": "LAB-12345", "title": "HbA1c", "recordedAt": "2026-11-29T08:10:00+03:00",
    "identity": { "rawName": "Mohammed Ahmed", "rawDob": "1971-02-03", "rawSex": "male" },
    "clinical": { "observations": [ { "code": "HBA1C", "rawName": "HbA1c", "valueNum": 9.1, "unit": "%", "flag": "H",
                                      "effectiveAt": "2026-11-29T08:10:00+03:00" } ] }
  }
}
```

`touchpoint` is one of `registration`, `queue_call`, `triage`, `consultation`, `lab`, `pharmacy`, `ward`, `imaging`. `record` uses the same format as the JSON import.

**Response.**

```json
{ "eventId": "hmis-2026-11-29-000123", "decision": "hold", "sourceRecordId": "<uuid or null>",
  "patientResolved": true,
  "flags": [ { "code": "SEX_CONFLICT", "severity": "high", "message": "...", "recommendedAction": "hold", "askForIdentifier": null } ],
  "replayed": false }
```

| Situation | Decision |
|---|---|
| No flags | `allow` |
| Patient cannot be resolved | `hold` at lab, pharmacy, imaging; otherwise `warn` with "ask for an identifier" |
| Record identity does not fit the patient named by `patientMrn` (score under 35, or sex, ID or birth-year conflict) | `hold` at lab, pharmacy, imaging; otherwise `warn` |
| High-severity consistency flag on this record | `hold` at lab, pharmacy, imaging |
| Other flags | `warn` |

The record is stored like any import. It is never linked to a patient automatically; `patientMrn` is used only to check whether the event fits that patient.

### Batch import

CSV (with a column mapping) or JSON, through `POST /api/import` (records clerk or admin) or `node dist/import.mjs --adapter csv|json [--mapping mapping.json] <file>` inside the app container. Records are validated, de-duplicated by origin and reference, matched to suggest links, and followed by a sweep.

### Future FHIR adapter (roadmap)

A pull adapter for the OpenMRS FHIR2 module (KenyaEMR): poll by `_lastUpdated`, map Patient, Encounter, Observation, Condition, MedicationRequest and ServiceRequest to the same source-record format, use `resourceType/id/_history/version` as the idempotent reference, authenticate with its own read-only service account, and pre-check new orders with the guard. Write-back (FHIR Flag and Provenance, and `$match` against the national client registry) would follow. Not built in this release.

---

## 15. Operations

### Install

Requirements: a Linux server with Docker Engine and the Compose plugin, `openssl`, and a TLS reverse proxy for staff access.

```sh
cp .env.example .env
for v in POSTGRES_PASSWORD APP_DB_PASSWORD; do sed -i "s|^$v=.*|$v=$(openssl rand -hex 24)|" .env; done
for v in DATA_ENC_KEY BLIND_INDEX_KEY WRISTBAND_KEY; do sed -i "s|^$v=.*|$v=$(openssl rand -base64 32)|" .env; done
sed -i "s|^HMIS_HOOK_SECRET=.*|HMIS_HOOK_SECRET=$(openssl rand -hex 32)|" .env
sed -i "s|^SEED_USER_PASSWORD=.*|SEED_USER_PASSWORD=|" .env
sed -i "s|^APP_BASE_URL=.*|APP_BASE_URL=https://nanak-one.hospital.local|" .env   # your address
docker compose up -d
```

Every placeholder in `.env.example` is rejected at start-up, so the stack cannot run on default values. Set `COOKIE_SECURE=false` only when serving plain HTTP on a local network address. Keep `.env` readable only by the operator (`chmod 600 .env`).

### Backup and restore

```sh
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > nanak-one-$(date +%F).dump
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < nanak-one-YYYY-MM-DD.dump
```

Backups contain names, dates of birth and clinical data in readable form: encrypt them and store them away from the server. Back up `.env` separately and securely. **Without `DATA_ENC_KEY` the encrypted identifiers and photos cannot be recovered; without `BLIND_INDEX_KEY` identifier matching stops working.**

### Key and password rotation

| Secret | Rotation |
|---|---|
| `APP_DB_PASSWORD` | Change in `.env` and restart the app; the start-up migration step sets the new password on the application role. |
| `POSTGRES_PASSWORD` | Used by Postgres only when the volume is first created. Change it inside the database (`ALTER ROLE`), then in `.env`, then restart. |
| `HMIS_HOOK_SECRET` | Generate a new value, set it in the HMIS and in `.env` at the same time, restart. |
| `WRISTBAND_KEY` | Changing it invalidates every printed wristband code; reissue bands. |
| `DATA_ENC_KEY`, `BLIND_INDEX_KEY` | No re-encryption tool is included yet. Do not change them on a database with data; rotation needs a re-encryption step (roadmap). |
| `ANTHROPIC_API_KEY` | Replace in `.env` and restart. |

### Upgrade

Back up first. Then update the code, `docker compose build`, `docker compose up -d`. Migrations are plain SQL, applied in order once each, at container start. Watch `docker compose logs app` for "Migrations complete."

### Demo mode

With `SEED_DEMO=true` and a `SEED_USER_PASSWORD` of at least 12 characters, the first start on an empty database loads the synthetic population and demo accounts (`nurse.demo`, `doctor.demo`, `clerk.demo`, `lab.demo`, `admin.demo`, `auditor.demo`), and the sign-in page offers one-click demo sign-in. Never enable demo mode on a server holding real data.

---

## 16. Implementation and sustainability

### Approach

Start small, measure, then scale ward by ward. Nanak One sits beside the HMIS, so a pilot changes no existing system and can be stopped at any time without data migration.

```mermaid
gantt
  title Rollout plan, illustrative dates
  dateFormat YYYY-MM-DD
  axisFormat %d %b
  section Prepare
  Assess current flows            :a1, 2027-01-04, 14d
  DPIA, policy and rule review    :a2, 2027-01-04, 21d
  Install on hospital server      :a3, 2027-01-18, 5d
  Baseline measurement            :a4, 2027-01-11, 14d
  section Pilot
  Train pilot staff               :p1, after a2, 5d
  One ward and one OPD clinic     :p2, after p1, 28d
  Review results with leads       :p3, after p2, 5d
  section Scale
  Second ward                     :s1, after p3, 14d
  Further wards and clinics       :s2, after s1, 42d
  section Sustain
  Monthly upkeep and review       :m1, after p2, 90d
```

![Rollout plan](diagrams/14-gantt-rollout.svg)

The dates are illustrative; the plan starts when the hospital is ready.

### 1. Assess current flows (2 weeks)

- Walk the patient journey at the pilot ward and clinic: registration, queue, triage, consultation, lab, pharmacy, ward rounds. Note where identity is checked today and where records change hands.
- Agree which HMIS feeds Nanak One receives (batch export, event hook, or both) and who owns each.
- Clinical, pharmacy and data-protection leads review the identifier policy (`policy.json`) and the guard's rule set (`kb.ts`), and complete the DPIA.

### 2. Baseline (before go-live)

- Count wrong-patient incidents and near misses from the hospital's existing incident reports for the previous months.
- Import a historical HMIS extract into Nanak One without giving staff access: the duplicate scan and the consistency sweep then show how many duplicate registrations and misfiled records already exist, with no change to anyone's work.
- Time a sample of identity checks at the desk and on the ward.

### 3. Pilot: one ward and one OPD clinic, 4 weeks

| Metric | Source | Baseline | After |
|---|---|---|---|
| Wrong-patient near misses caught (guard blocks and hard stops, records reassigned to the right patient) | Safety impact page, audit log | Incident reports | Counted live |
| Identity check completion rate (actions on an order preceded by a passed check of that patient) | Verification events and order actions | Sample audit | Counted live |
| Duplicate registrations found and decided | Duplicates queue | Historical extract | Counted live |
| Time per identity check | Verification events | Timed sample | Counted live |
| Override rate and reasons | Guard runs and verifications | Not applicable | Reviewed weekly |
| Staff feedback | Short survey at weeks 2 and 4 | Not applicable | Survey |

Go or no-go for scaling is decided with the clinical leads at the end of the pilot, against targets they set during the assessment.

### 4. Train staff

- One **30-minute session per role**, on the real screens with demo data: nurses (find patient, identity check, medication round, flags), doctors (summary, flags, reassign), records clerks (registration search, review queue, duplicates), lab (find patient, sample collection).
- A role card per person, matching the tasks above.
- The **start-of-shift pledge** already appears for nurses, doctors and lab staff once per browser session, at the top of their first screen ("I check two identifiers for every patient, every time, before any medicine, sample or scan").
- In-app first-run tips per role are planned for the pilot.

### 5. Scale ward by ward

Add one ward or clinic at a time, about two weeks each, after the previous one is stable. Each step repeats the short training and adds its service point and ward board. No step needs new hardware.

### Hosting and operation

| Item | Plan |
|---|---|
| Where | The hospital's existing server, or one small virtual machine. Two containers, PostgreSQL and the app. Sizing is to be confirmed during the pilot. |
| Network | Runs entirely on the hospital LAN behind the hospital's TLS reverse proxy. No internet connection is needed unless the optional Claude features are enabled. |
| Backups | Nightly encrypted database dump kept off the server, `.env` stored separately, a restore test each month (section 15). |
| System owner | A named person in hospital IT owns the installation, backups, updates and accounts, with a named clinical lead who owns the identifier policy and the guard's rule set. |

### Upkeep effort per month (estimate)

| Task | Who | Effort |
|---|---|---|
| Check backups, run a restore test, apply updates | IT system owner | 2 to 4 hours |
| Accounts: joiners and leavers | Admin | Under 1 hour |
| Review overrides and open flags | Clinical lead | 1 to 2 hours |
| Work the review and duplicate queues | Records clerks | Part of daily work; depends on volume |
| Review the rule set and identifier policy | Clinical and pharmacy leads | Quarterly, about 2 hours |

### Running cost

There is no licence fee, and hosting runs on hardware the hospital already has. **The only running cost is the optional Claude calls**, and only when the hospital enables them.

Estimate per 1,000 AI bedside summaries with `claude-haiku-5-5`, at USD 0.10 per million input tokens and USD 0.50 per million output tokens (Anthropic's published rate at the time of writing; **check current pricing** before budgeting):

| Assumption per summary | Input tokens | Output tokens | Cost per 1,000 summaries |
|---|---|---|---|
| Small chart | 2,000 | 500 | about USD 0.45 |
| Large chart | 6,000 | 2,000 | about USD 1.60 |

Output tokens include the model's reasoning. Flag explanations and case reviews are of a similar size. The app logs input and output token counts for every call (never the content), so the hospital can compute its actual cost from the logs.

---

## 17. Limitations and roadmap

**Limitations in this release**

- No write-back to the HMIS; corrections are recorded in Nanak One for the records team to apply.
- Access is by role across the hospital; ward-level scoping and break-the-glass access are not yet built.
- Names and dates of birth are not field-encrypted (they are needed for matching and display).
- The guard's rule set and the identifier policy are demonstrations that need clinical and data-protection review.
- The face check is calibrated on synthetic faces only; it needs on-site validation with consenting people and the hospital's cameras before it is relied on. Fingerprint, iris and vein matching are not available.
- No tool yet to rotate the data and blind-index keys.
- Accuracy is measured on synthetic data only; a supervised pilot on real data, under a DPIA, is needed before relying on the numbers.
- Wristband scanning has not yet been tested with real captures of printed bands (blur, angle, low light, glare, damage).

**Roadmap**

1. FHIR pull adapter for OpenMRS and KenyaEMR, then write-back of flags and provenance.
2. Ward scoping and break-the-glass access with reason.
3. Key rotation and re-encryption tooling.
4. Rule-set and policy editor for the hospital's clinical leads, with versioning.
5. On-site validation of the face check (real cameras and light, consenting volunteers), and a certified engine through the adapter for fingerprints, tested against the vendor's certified kit.
6. A pharmacy role over medication orders.
7. Threshold tuning and evaluation on de-identified hospital data, with the hospital's approval.
