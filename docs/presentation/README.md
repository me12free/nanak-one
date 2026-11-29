# Nanak One: presentation pack

**Right patient, right record, every step.** A patient-identity safety layer for Guru Nanak Ramgarhia Sikh Hospital that stops the wrong patient getting the wrong medicine, test or record, from registration to follow-up.

| What | Link |
|---|---|
| Demo video (2 minutes, end to end) | [Nanak_One_demo.mp4](Nanak_One_demo.mp4) |
| Narrated presentation (under 4 minutes: the demo first, then slides with voice) | [Nanak_One_presentation.mp4](Nanak_One_presentation.mp4) |
| Presentation script (PDF) | [Nanak_One_script.pdf](Nanak_One_script.pdf) |
| Slides (9 pages) | [Nanak_One_pitch.pdf](Nanak_One_pitch.pdf) |
| Architecture on one page | [Nanak_One_architecture.pdf](Nanak_One_architecture.pdf) |
| Slide images | [slides/](slides/) |
| Full system document | [../SYSTEM.md](../SYSTEM.md) |

## The problem

Two patients called Mohammed Ahmed and Mohamed Ahmed on the same ward, with different diagnoses. The hospital already records three names, date of birth and phone, yet mix-ups still happen at the handoffs: the queue call, the lab label, the wrong file, the pharmacy.

## What Nanak One does

1. **Finds one record.** Search before creating catches the same person under another spelling. Staff confirm every link and nothing is merged automatically.
2. **Proves who the patient is, with the right check for each person.**

   | Patient | First check | Second check (high risk) | Never used |
   |---|---|---|---|
   | Newborn | Scan the mother's signed wristband | Guardian states baby's name and date of birth | Fingerprints, face |
   | Child | Guardian states name and date of birth | Birth certificate scan, or SMS code to guardian | Child's own ID |
   | Adult | Name and date of birth, or SMS code | Face check, or ID card scan | Bed number |
   | Elderly | Name and date of birth, or next of kin | Stricter face check and ID card scan | Fingerprints |
   | Inpatient | Signed wristband scan | One check above before any medicine or sample | Wristband alone |
   | Unconscious | Temporary wristband on arrival | Second staff member confirms; reconciled later | Guessing |
   | Declines photo | Name and date of birth, or SMS code | ID number check | Photo, face |

   Low-risk visits need one check. Look-alike patients, medicines, samples, bed moves and discharge need two.
3. **Checks the action fits the patient.** Before any medicine, sample or scan, the order is compared with this patient's records and any look-alike. Insulin for the patient in bed 3 is blocked because it fits the diabetic patient in bed 9.
4. **Learns and fixes.** Every handoff is tracked. Reports show waiting times, bottlenecks and the riskiest step, with one change to make, and export to PDF for the quality committee.

## Claude at every stage, with a human in the loop

| Stage | What Claude does |
|---|---|
| Registration | Reviews possible matches: same person or a new file? |
| Identity check | Reviews every check: enough, one more check, or stop and escalate |
| Before care | Bedside summary of the right patient, every line cited |
| Medicine and sample | Explains every block to the nurse in plain words |
| Records team | Second opinion on duplicates and mismatched records |
| Consultation | Drafts the visit note; flags a wrong name or sex |
| Bed move and discharge | Handover and discharge summary in English and Kiswahili |
| Quality committee | Finds where errors happen and the one change to make |

Claude finds the grey areas and flags issues; staff verify and sign off every decision. Claude only receives pseudonymised facts, never names, ID numbers, faces or voices.

## Built for the hospital's reality

Runs on the hospital's own server and sits beside the current hospital system. Outpatient queue by ticket and room with a bilingual waiting-room display and spoken calls, SMS visit pass, and the patient confirms "Yes, this is me / Ndiyo, ni mimi".

## Measured, not claimed

- 0 automatic wrong links, by design
- 98.8% face verification on the public LFW benchmark
- Duplicate precision 1.000 on the public FEBRL benchmark
- 98.9% matching recall on 1,051 records with planted errors
- 0 wrong wristband reads in 150 test scans
- 1,350+ automated tests

Synthetic data only. Open source under the Apache-2.0 licence.

## Five-minute presentation script

**Opening (slide 2), 0:00.** "Mohammed Ahmed is in bed 3. Mohamed Ahmed is in bed 9. Same ward, almost the same name. One of them is diabetic. This hospital already records three names, date of birth and phone number, but mix-ups happen at the handoffs: the queue call, the lab label, the pharmacy window, the bed move. So we built Nanak One, a patient-identity safety layer that sits beside the hospital's current system and checks one thing at every step: is this the right patient for this action?"

**Checks for each patient group (slide 3), 0:40.** "There is no single check that works for everyone, so Nanak One picks the right one. A newborn is identified by the mother's signed wristband; we never use fingerprints or a face check on a newborn. A child is confirmed by the guardian. An adult states name and date of birth or receives an SMS code, and high-risk moments add an ID card scan or an on-site face check. An elderly patient gets a stricter face check or next of kin confirms. An inpatient's wristband is never enough alone before a medicine or sample. An unconscious patient gets a temporary wristband and a second staff member confirms. Anyone who declines a photo is fully supported. Low-risk visits need one check; look-alikes, medicines, samples, bed moves and discharge need two."

**Claude at every stage (slide 5), 1:40.** "Claude is the intelligence at every stage. At registration it reviews possible matches. At every identity check it advises: sufficient, one more check, or stop and escalate. Before care it summarises the right patient with every line cited. When a medicine or sample is blocked, it explains why. It gives the records team a second opinion, drafts the consultation note, and writes handovers and discharge summaries in English and Kiswahili. Human in the loop: Claude finds the grey areas and flags the issues; staff verify and sign off every decision."

**Live demo, 2:30.** Register: scan an ID, and search before creating finds the existing file, so no duplicate is opened. Ward board: the nurse is about to give insulin to bed 3 and confirms identity with the check chosen for this patient. **Blocked:** the insulin fits Mohamed Ahmed in bed 9, the patient with diabetes. Claude explains why; the nurse decides. Monitoring: every handoff is tracked, with the one change to make and a PDF for the quality committee.

**Proof (slide 6), 4:15.** "Zero automatic wrong links. 98.8% face accuracy on a public benchmark. Over 1,350 automated tests. Synthetic data only, on the hospital's own server."

**Close (slide 9), 4:40.** "Clinical, AI, engineering and patient care in one team, built for how this hospital actually works. Nanak One. Right patient. Right record. Every step."

## Team

| Name | Role |
|---|---|
| John Ekiru | Engineering lead |
| Victor Mutua | Clinical lead |
| Teresiah Njeri Kamatu | AI and data lead |
| Leonard Boma | AI engineering |
| Mary Njuguna | Care and patient experience |
