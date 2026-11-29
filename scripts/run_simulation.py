"""
Expected titles simulation (design: docs/simulation_spec.md).

Reads the build outputs in data/ (run scripts/build_playoff_qb_logs.py first) and
writes docs/validation.md plus the model outputs:
  data/winprob_model.json, data/winprob_coefficients.csv (incl. leave-one-QB-out fits),
  data/winprob_playoff_predictions.csv

Usage (from the repo root):
    python scripts/run_simulation.py [--through ratings|winprob]

Exits non-zero only on a hard failure (broken data, impossible values), after writing the report;
statistical checks are reported diagnostics (spec section 2).
"""
import argparse
import sys

from sim import validation


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--through", choices=validation.PHASES, default=validation.PHASES[-1],
                    help="last build phase to run")
    ap.add_argument("--data", default="data")
    ap.add_argument("--report", default="docs/validation.md")
    a = ap.parse_args()

    rep = validation.generate(through=a.through, data_dir=a.data, out=a.report,
                             log=lambda m: print(m, file=sys.stderr))
    for name, ok, detail, hard in rep.checks:
        tag = "PASS" if ok else ("FAIL" if hard else "MISS")
        print(f"{tag}  {name}: {detail}", file=sys.stderr)
    print(f"wrote {a.report}", file=sys.stderr)
    misses = [c for c in rep.checks if not c[1] and not c[3]]
    if misses:
        print(f"{len(misses)} diagnostic(s) missed (reported, not a stop); see {a.report}", file=sys.stderr)
    if rep.hard_failures:
        sys.exit(f"{len(rep.hard_failures)} hard check(s) failed; see {a.report}")


if __name__ == "__main__":
    main()
