# Face benchmark on public real-face datasets

Measures the face pipeline in `src/lib/face` (YuNet 2023mar detection, 5-point alignment, SFace 2021dec embedding with flip averaging, cosine score, the quality gate and the per-group decision thresholds in `calibration.json`) on two public datasets of real faces.

The repo ships the scripts and the numeric results only. The images are downloaded on demand to a directory outside the repo and are never committed: the people in them did not agree to be redistributed with this software. The result files hold counts and rates only, no images, file names or person names.

## Datasets

| Dataset | Used for | Size used | Licence | Source |
|---|---|---|---|---|
| Labeled Faces in the Wild (LFW), original 250x250 images, `pairs.txt` (View 2) | Verification: same person or not | 6,000 pairs (10 folds of 300 genuine + 300 impostor), 7,701 distinct images | No licence is published; distributed by the University of Massachusetts for research use. Cite: Huang, Ramesh, Berg, Learned-Miller, "Labeled Faces in the Wild", UMass Amherst TR 07-49, 2007 | scikit-learn figshare mirror (`ndownloader.figshare.com/files/5976006` and `/5976018`); the official `vis-www.cs.umass.edu/lfw` host did not respond at build time. SHA-256 checked against the values pinned by scikit-learn |
| FairFace, validation split, padding 1.25 | Face detection and capture-quality gate by age group and race label | 581 images: 14 per (age group, race label) cell; 0-2 and 60+ cells are slightly short (the split has fewer of them) | CC BY 4.0 (stated in the official repository README and on the dataset card). Cite: Karkkainen and Joo, "FairFace: Face Attribute Dataset for Balanced Race, Gender, and Age", WACV 2021 | Hugging Face mirror `HuggingFaceM4/FairFace`, revision `54d573cdb8b5af490ba8da9da2799628f6e5c496`, through the datasets-server `rows` API. Rows are taken in row order, first ones per cell, so the sample is deterministic. SHA-256 of every image is recorded in the local `manifest.json` and checked before use |

Downloads: about 181 MB for LFW and 14 MB for FairFace.

## How to run

```sh
cd app
export FACE_BENCH_DATA=/absolute/path/outside/the/repo
scripts/benchmarks/face/download.sh                     # LFW + pairs.txt with SHA-256 checks, then the FairFace sample
nice -n 19 npx tsx scripts/benchmarks/face/run-lfw.ts       # about 10 minutes on a laptop CPU
nice -n 19 npx tsx scripts/benchmarks/face/run-fairface.ts  # under a minute
```

Results are written to `results/lfw.json` and `results/fairface.json`. The downloaded files are treated as data only: archives are checked for unsafe paths and only `.jpg` files are extracted; images are only decoded by `sharp`.

## Method

- LFW: every image goes through `analyse()` in enrolment mode (largest face). Images that fail the quality gate are embedded again with the gate off so that every pair gets a score; the quality-gated subset is reported separately. Accuracy uses the standard 10-fold protocol (threshold chosen on 9 folds, tested on the 10th). TAR at a given FAR is computed over all 3,000 impostor pairs, so FAR 0.1% means at most 3 impostor pairs above the threshold: that point is coarse. The calibrated decision applies `decide()` with the adult, elderly and child thresholds.
- FairFace: every image goes through `analyse()` in live-capture mode, as a camera frame would. "Detected" means a face was found; "passed" means the frame passed the whole quality gate (single face, size, detector score, sharpness, head turn). FairFace has no identity labels, so it gives no matching accuracy.

## Results (calibration `fc1-2026-11-28`, run 29 Nov 2026)

### LFW verification (6,000 pairs)

| Measure | All pairs | Quality-gated pairs only (3,474) |
|---|---|---|
| Detector failure rate (no face found) | 0.00% of 7,701 images | |
| Quality-gate pass rate | 75.96% of images (blurry 1,497, too small 236, turned 115, low score 3) | |
| 10-fold accuracy | 98.80% (std 0.47%) | 99.05% (std 0.43%) |
| Equal error rate | 1.68% (score 0.276) | 1.10% |
| TAR at FAR 1% | 98.27% (score 0.294) | 98.94% |
| TAR at FAR 0.1% | 97.63% (score 0.354) | 97.66% |

At the calibrated thresholds (all 6,000 pairs):

| Group thresholds (match / no match) | Genuine: match | Genuine: inconclusive | Genuine: no match | Impostor: match (false match) | Impostor: inconclusive | Impostor: no match |
|---|---|---|---|---|---|---|
| Adult 0.626 / 0.30 | 67.33% | 30.93% | 1.73% | 0.00% | 0.83% | 99.17% |
| Elderly 0.656 / 0.30 | 57.03% | 41.23% | 1.73% | 0.00% | 0.83% | 99.17% |
| Child 0.697 / 0.30 | 42.43% | 55.83% | 1.73% | 0.00% | 0.83% | 99.17% |

### FairFace detection and quality (581 images, live-capture mode)

| Group | Images | Detection rate | Quality pass rate |
|---|---|---|---|
| All | 581 | 99.48% | 53.36% |
| Age 0-2 | 94 | 100% | 67.02% |
| Age 3-9 | 98 | 100% | 54.08% |
| Age 10-19 | 98 | 98.98% | 43.88% |
| Age 20-39 | 98 | 98.98% | 45.92% |
| Age 40-59 | 98 | 100% | 52.04% |
| Age 60+ | 95 | 98.95% | 57.89% |
| Black | 84 | 100% | 44.05% |
| East Asian | 84 | 97.62% | 54.76% |
| Indian | 84 | 100% | 48.81% |
| Latino/Hispanic | 81 | 100% | 49.38% |
| Middle Eastern | 80 | 100% | 56.25% |
| Southeast Asian | 84 | 100% | 60.71% |
| White | 84 | 98.81% | 59.52% |

Quality failures overall: blurry 95, second face in frame 94, head turned 78, no face 3, low detector score 1. Per-cell numbers (age group by race label, 14 images each) are in `results/fairface.json`.

## Limitations

- LFW is mostly adult public figures photographed by press cameras, with few children, few elderly people and few Black African faces. It is not representative of this hospital's patients, cameras or lighting. Treat it as a sanity check of the pipeline on real faces, not as the accuracy in use.
- FairFace has no identity pairs, so it measures detection and capture quality only, not matching. Its images are web photos cropped around one face with padding; many are low resolution, turned or include a second person, so the quality pass rate here is lower than for a frame taken face-on at the desk. Compare groups with each other, not with live capture.
- Group samples are small (about 84 to 98 images per group, 14 per cell): a difference of under about 15 percentage points between two groups is within sampling noise.
- Race labels are FairFace's annotated perceived categories, not self-reported identity, and "Black" there is not specific to East African faces.
- FAR 0.1% on LFW rests on 3,000 impostor pairs. Lower error rates need far larger impostor sets.
- None of this replaces on-site validation with consenting patients and the hospital's own cameras.
