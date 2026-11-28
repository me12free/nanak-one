# FEBRL dataset 3

- Source: https://raw.githubusercontent.com/moj-analytical-services/splink_datasets/master/data/febrl/dataset3.csv (byte copy of `dataset3.csv` from the Febrl distribution, also shipped in the Python Record Linkage Toolkit as `recordlinkage.datasets.load_febrl3`).
- Origin: generated with the data set generator of Febrl (Freely Extensible Biomedical Record Linkage), Peter Christen, Australian National University. Febrl is released under the Mozilla Public License 1.1, as listed on the Febrl SourceForge project page (https://sourceforge.net/projects/febrl/). Redistributed in the Python Record Linkage Toolkit (BSD 3-Clause) and in splink_datasets (MIT).
- Content: 5,000 fully synthetic records (2,000 originals, 3,000 duplicates, up to 5 duplicates per original, at most 10 modifications per field). Ground truth is the original number inside `rec_id` (`rec-<n>-org` / `rec-<n>-dup-<k>`). No real people.
- Downloaded: 2026-11-28 with curl. SHA-256: 0e667330458ae88dd3d6b9cab39af4e7629a2fef98a810d0ea5f15e48220bdbf
- Not modified. Read as data only.
- Reference: P. Christen, "Febrl: an open source data cleaning, deduplication and record linkage system with a graphical user interface", KDD 2008.
