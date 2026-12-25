"""Runs the tests of a plugin side by side. Each has a made-up product and folders of its own, and mostly waits."""
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor


def side_by_side(suite, at_once):
    """Returns whether something is wrong, for `sys.exit`. No test at all is wrong too."""
    def each(suite):
        for one in suite:
            yield from each(one) if isinstance(one, unittest.TestSuite) else (one,)

    def run(test):
        result = unittest.TestResult()
        test.run(result)
        return result

    tests = list(each(suite))
    with ThreadPoolExecutor(at_once) as pool:
        results = list(pool.map(run, tests))
    wrong = [one for result in results for one in result.errors + result.failures]
    skipped = [one for result in results for one in result.skipped]
    for test, why in wrong:
        print(f"FAIL {test}\n{why}", file=sys.stderr)
    for test, why in skipped:
        print(f"skipped {test}: {why}")
    print(f"{len(tests)} tests, {len(wrong)} failures, {len(skipped)} skipped")
    return bool(wrong) or not tests
