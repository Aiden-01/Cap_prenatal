"""Manual entry point. This module cannot publish to production."""

import argparse
import json
import sys

from .engine import FAILURES, Interrupted, Sandbox, retention
from .release import Checkout, Rejected, approval, read_object


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    init = actions.add_parser("init-sandbox")
    init.add_argument("--sandbox", required=True)
    init.add_argument("--sha", required=True)
    for name in ("dry-run", "simulate"):
        task = actions.add_parser(name)
        for parameter in ("sandbox", "checkout", "policy", "approval", "sha"):
            task.add_argument("--" + parameter, required=True)
        if name == "simulate":
            task.add_argument("--artifact", required=True)
            task.add_argument("--failure", choices=FAILURES)
    recover = actions.add_parser("recover-simulation")
    recover.add_argument("--sandbox", required=True)
    keep = actions.add_parser("retention-report")
    keep.add_argument("--catalog", required=True)
    try:
        args = parser.parse_args(argv)
        if args.action == "retention-report":
            catalog = read_object(args.catalog)
            result = retention(catalog["entries"], catalog["protected"])
        else:
            box = Sandbox(args.sandbox)
            if args.action == "init-sandbox":
                box.initialize(args.sha)
                result = {"status": "synthetic-sandbox-initialized", "active_sha": box.served()}
            elif args.action == "recover-simulation":
                result = box.recover()
            else:
                source = Checkout(args.checkout)
                proof = approval(read_object(args.policy), read_object(args.approval), args.sha)
                if args.action == "dry-run":
                    result = box.plan(source, proof)
                else:
                    result = box.simulate(source, proof, args.artifact, args.failure)
        print(json.dumps(result, indent=2, ensure_ascii=True))
        return 1 if result.get("status") in {
            "failed-before-cutover", "rolled-back-in-simulation", "rollback-failed",
        } else 0
    except Interrupted:
        print(json.dumps({"status": "synthetic-interruption", "recovery_required": True}), file=sys.stderr)
        return 3
    except (Rejected, OSError, ValueError, KeyError) as failure:
        print(json.dumps({"status": "rejected", "reason": getattr(failure, "reason", "invalid-local-input")}),
              file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
