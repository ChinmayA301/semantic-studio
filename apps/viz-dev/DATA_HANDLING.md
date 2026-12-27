# DATA_HANDLING.md

**Written before the first real dataset is requested, not after.** If a forwarder is going to
be asked for operational data, the answer to "what will you do with it" has to exist in writing
first, and it has to be enforced in code rather than promised in a paragraph.

Everything below is live in `backend/adapters/csv_import.py` today, running against synthetic
data. Nothing here is aspirational.

## What is never collected

The contract has **no field capable of holding** any of the following. This is a shape
constraint, not a policy — an export containing them fails validation with the offending
columns named, rather than being quietly accepted and the extra data ignored:

- shipper, consignee or notify-party **names**
- **personnel**: no operator, broker, driver or desk-agent identities
- **cargo descriptions**, commodity text, or HS-code-level detail
- **free text** of any kind: no email bodies, no notes, no exception commentary
- **contact details**: no addresses, phone numbers or email addresses
- **commercial terms**: no rates, contracts or customer pricing

`charge_variance_pct` is a percentage against a quoted rate. The rate itself is not collected.

## What is collected, and in what form

| Category | Form |
|---|---|
| Identifiers (shipment, shipper, carrier) | HMAC-SHA256, salted, truncated to 16 hex chars, prefixed `h:` |
| Milestones | DCSA event codes and timestamps |
| Operational attributes | lane key, free days, exam flags and durations, lag durations |
| Warehouse-served signals | value plus **both** clocks — `valid_from` and `recorded_at` |
| Partition | `history` / `holdout` |

Lane is an opaque key. Origin and destination port names are optional, and a forwarder who
would rather not disclose their lane structure can withhold them without breaking anything.

## Hashing

- **HMAC-SHA256 with a salt, not a bare hash.** Shipment references come from a small,
  guessable space; an unsalted digest of `MSKU1234567` is reversible by anyone who can
  enumerate the format.
- The salt is read from `VOS_HASH_SALT`, or from a file at `~/.visual-ops-os/salt`. It is
  **never** in the repository, never in the image, and never in a committed `.env`.
- **There is no flag to skip hashing.** The importer raises `MissingSalt` and refuses to run
  rather than falling back to plaintext. A privacy control with an override is a default.
- Hashing happens **at ingest**, before anything is written or held. Plaintext identifiers exist
  only in the file the forwarder supplied, on their side of the boundary.
- Values already prefixed `h:` are passed through, so a forwarder who prefers to hash on their
  own side with their own salt can — and then we never see the identifiers at all. **This is the
  preferred arrangement** and is worth offering first.

## Retention and location

- Imported data stays on the machine doing the import. There is no upload path, no external
  call, and no telemetry — the prototype makes no outbound network requests at all
  (`MOCK_LLM=1` is the default and the entire demo runs with no API key present).
- `backend/data/` is gitignored except for the committed synthetic `seed.sqlite`. A real
  dataset never enters version control.
- The public demo runs on synthetic data only. No imported dataset is ever deployed.
- Deletion is deleting the directory. There is no other copy.

## What gets published

Screens show aggregates over the population and single-shipment traces identified by hashed id.
Every screen footer states the data source, so a screenshot from imported data cannot be
mistaken for one from the synthetic seed:

```
Imported dataset · N shipments · source: CSV export · identifiers hashed at ingest
```

## Signals a forwarder will not have

The synthetic generator knows things a real feed does not — most importantly the true export
clearance time, which is what distinguishes recoverable from irrecoverable documentation
lateness. On imported data those signals are **absent, and reported as absent**
(`ImportReport.unavailable_signals`); anything depending on them fails loudly instead of
silently evaluating to false.

This has a direct consequence worth stating plainly: the recoverable/irrecoverable split that
bounds the headline result on synthetic data **cannot be computed on real data**. Analyses that
rely on it are synthetic-only, and the predictive-validity harness must not quietly substitute
a proxy for it.

## The ask

What a forwarder is being asked for, in full:

> A CSV export of closed shipments on a few lanes over 12–18 months: one row per shipment with
> lane, free days, exam and hold durations, drayage and broker lag, and — if you have them —
> the timestamps for gate-in, cutoff, departure, arrival, discharge and availability. Hash the
> shipment and shipper references yourself if you prefer; we hash them on ingest either way. No
> names, no cargo descriptions, no rates, no free text. `tools/export_contract.py` emits the
> exact shape from our synthetic data, so you can diff against it.

If the answer is yes, the resulting result is empirical. If it is no, the prototype stays a
coherence argument and `LIMITATIONS.md` continues to say so.
