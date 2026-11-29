"""
Expected titles simulation (design: docs/simulation_spec.md).

Reads the build outputs in data/ (run scripts/build_playoff_qb_logs.py first) and
writes docs/validation.md plus the model outputs:
  data/winprob_model.json, data/winprob_coefficients.csv (incl. leave-one-QB-out fits),
  data/winprob_playoff_predictions.csv

Usage (from the repo root):
    python scripts/run_simulation.py [--through ratings|winprob]

Exits non-zero if any validation check fails, after writing the report.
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
    failed = [name for name, ok, _ in rep.checks if not ok]
    for name, ok, detail in rep.checks:
        print(f"{'PASS' if ok else 'FAIL'}  {name}: {detail}", file=sys.stderr)
    print(f"wrote {a.report}", file=sys.stderr)
    if failed:
        sys.exit(f"{len(failed)} validation check(s) failed; see {a.report}")


if __name__ == "__main__":
    main()
