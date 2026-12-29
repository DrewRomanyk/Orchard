"""Runs the tests of a plugin side by side. Each has a made-up product and folders of its own, and mostly waits."""
import os
import sys
import time
import unittest
from concurrent.futures import ThreadPoolExecutor


def side_by_side(suite, at_once):
    """
    Returns whether something is wrong, for `sys.exit`. No test at all is wrong too. It plays each test by itself, so
    `setUpClass`, `setUpModule` and `expectedFailure` have no effect here: write tests without them.
    """
    def each(suite):
        for one in suite:
            yield from each(one) if isinstance(one, unittest.TestSuite) else (one,)

    def run(test):
        result = unittest.TestResult()
        test.run(result)
        return result

    tests, began = list(each(suite)), time.monotonic()
    with ThreadPoolExecutor(at_once) as pool:
        results = list(pool.map(run, tests))
    failures, errors, skipped = ([one for result in results for one in getattr(result, kind)]
                                 for kind in ("failures", "errors", "skipped"))
    for test, why in failures + errors:
        print(f"FAIL: {test}\n{why}", file=sys.stderr)
    for test, why in skipped:
        print(f"skipped {test}: {why}")
    # Only for the whole of `main`, because an agent pays for each line that it reads. A test that failed says so above.
    if os.environ.get("ORCHARD_NAME_TESTS"):
        for test in (test for test, result in zip(tests, results) if result.wasSuccessful() and not result.skipped):
            print(f"passed {test}")
    # The words of unittest, here and for what failed, because scripts/what-ran.mjs reads them.
    print(f"Ran {len(tests)} tests in {time.monotonic() - began:.3f}s\n")
    numbers = {"failures": len(failures), "errors": len(errors), "skipped": len(skipped)}
    print("FAILED" if failures or errors else "OK", f"({', '.join(f'{name}={n}' for name, n in numbers.items())})")
    return bool(failures or errors) or not tests
