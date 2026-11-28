# Public benchmark

Measures the matching engine (`src/lib/matching`, engine `m1`) on two open record-linkage datasets with ground-truth duplicate labels, in addition to our own Kenyan synthetic set.

## Datasets

| Dataset | Records | People | True duplicate pairs | Licence | Files |
|---|---|---|---|---|---|
| `fake_1000` (Splink built-in dataset) | 1,000 | 251 | 2,031 | MIT (MoJ Analytical Services) | `app/data/benchmarks/fake_1000/` |
| FEBRL dataset 3 (Febrl generator) | 5,000 | 2,000 | 6,538 | Febrl: MPL 1.1; redistributed under BSD 3-Clause and MIT | `app/data/benchmarks/febrl3/` |

Both are fully synthetic (no real people) and carry typos, missing values, nicknames, swapped and changed dates of birth, and multiple duplicates per person. Source URLs, SHA-256 checksums and licence notes are in each folder's `ATTRIBUTION.md`. Files are read as data only and are not modified.

## How to run

```sh
cd app
npx tsx scripts/benchmarks/run.ts                       # both datasets, blocked mode (a few seconds)
npx tsx scripts/benchmarks/run.ts febrl3                # one dataset
npx tsx scripts/benchmarks/run.ts --exhaustive          # also score every pair (fake_1000 about 35 s, febrl3 about 21 min)
```

Results go to `app/data/benchmarks/<name>/results.json`. A blocked run keeps the last exhaustive result if the engine version is unchanged.

Two modes:

- **Blocked**: `duplicateCandidates` over the whole file, the same blocking and scoring the app uses to propose double registrations. This is the end-to-end number.
- **Exhaustive**: `scorePair` on every pair (499,500 pairs for fake_1000, 12,497,500 for febrl3). Measures the scorer alone, with no blocking loss, and records a score histogram of true and false pairs.

A pair counts as predicted when the engine returns it in the Strong band (score >= 60) or in Possible or Strong (score >= 35). Metrics are pairwise precision, recall and F1.

## Field mapping

| Our feature | fake_1000 | febrl3 |
|---|---|---|
| name | `first_name` + `surname` | `given_name` + `surname` |
| dob | `dob` (ISO) | `date_of_birth` (YYYYMMDD; unparseable or empty becomes unknown) |
| national ID | none | `soc_sec_id` (second variant only) |
| phone | `email` as a stand-in contact identifier (second variant only) | none |
| SHA number, sex, other names, hospital number | none | none |

Each dataset is run with and without the extra identifier: `name_dob` uses only the fields every dataset shares with a Kenyan HMIS record.

## Results (engine m1, real output of the commands above)

### Blocked (`duplicateCandidates`)

| Dataset | Variant | Band | TP | FP | FN | Precision | Recall | F1 | Auto-linked |
|---|---|---|---|---|---|---|---|---|---|
| fake_1000 | name_dob | Strong | 0 | 0 | 2,031 | n/a (no predictions) | 0 | 0 | 0 |
| fake_1000 | name_dob | Possible+ | 772 | 0 | 1,259 | 1.0000 | 0.3801 | 0.5508 | 0 |
| fake_1000 | + email as contact | Strong | 137 | 0 | 1,894 | 1.0000 | 0.0675 | 0.1264 | 0 |
| fake_1000 | + email as contact | Possible+ | 931 | 0 | 1,100 | 1.0000 | 0.4584 | 0.6286 | 0 |
| febrl3 | name_dob | Strong | 0 | 0 | 6,538 | n/a (no predictions) | 0 | 0 | 0 |
| febrl3 | name_dob | Possible+ | 4,354 | 2 | 2,184 | 0.9995 | 0.6660 | 0.7993 | 0 |
| febrl3 | + soc_sec_id as national ID | Strong | 4,038 | 0 | 2,500 | 1.0000 | 0.6176 | 0.7636 | 0 |
| febrl3 | + soc_sec_id as national ID | Possible+ | 5,278 | 0 | 1,260 | 1.0000 | 0.8073 | 0.8934 | 0 |

Blocked runtime: 0.15 to 0.19 s on fake_1000 and 3.3 to 3.5 s on febrl3 per variant.

### Exhaustive (`scorePair`, every pair)

Identical to blocked on febrl3 (blocking lost no true pair). On fake_1000, blocking lost 3 true pairs (name_dob: 775 TP, recall 0.3816, F1 0.5524) and 2 (with email: 933 TP, recall 0.4594, F1 0.6296); precision is the same. febrl3 exhaustive took 21 minutes.

### Auto-linked pairs

0 in every run. The engine returns suggestions only; the script throws if any result carries a link decision.

## What the numbers say

- **Precision is the strength.** Across 13 million scored pairs, the engine proposed 2 wrong pairs, both in the Possible band (febrl3, name and date of birth only), and never a wrong Strong pair.
- **Strong needs an identifier, by design.** Name plus date of birth can score at most 55 (28 + 5 + 22), or 58 with sex (these datasets have none), below the Strong threshold of 60, so name-only matches are always Possible and go to a human. With a national-ID-like number, 62% of febrl3 duplicate pairs reach Strong with no false positive.
- **Recall is the gap, and the datasets show why.**
  - fake_1000 duplicates often change the date of birth by years and use English nicknames (Rob for Robert); the engine has no English nickname table and treats a birth date more than 2 years apart as strong evidence against (-25).
  - FEBRL injects typos into `soc_sec_id` in duplicates; the engine scores a different national ID as -35, so a corrupted ID hides an otherwise good match. This is deliberate for a patient-safety tool (a different ID is the main signal of two different people), and it costs recall here.
- **Threshold headroom.** The exhaustive score histogram on fake_1000 (name_dob) shows 227 true pairs and 3 false pairs scoring 30 to 34, just under Possible. Lowering Possible to 30 would raise recall there at a small precision cost. Thresholds are not tuned to these datasets.

## Limitations

- Neither dataset has sex, phone, SHA number, hospital number or alternative names, so those features never fire; on febrl3 the national ID slot holds a social security number, on fake_1000 the phone slot holds an email address.
- Names are UK and Australian style. The Kenyan name variant map, honorific list and common-token weights are not exercised as they are on Kenyan data.
- Both datasets are synthetic, generated with their own error models; real HMIS error patterns (for example estimated dates of birth such as 1 January) differ.
- Pairwise metrics count every pair inside a cluster; a person with 5 duplicates contributes 15 pairs, so large clusters weigh more.
