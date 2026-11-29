# Contributing to SurveyDraft NG

## Working principles
- Keep geometry functions deterministic and independent of UI code.
- Add tests for every numeric algorithm and bug fix.
- Do not silently mutate source observations.
- Do not invent CRS transformation parameters.
- Keep PDF rendering vector-based and scale-aware.
- Label illustrative sample data as sample data.
- Do not represent the product as a certification authority.

## Before submitting a change
1. Explain the user problem it solves.
2. Add or update tests.
3. State units and conventions for numeric work.
4. Include benchmark evidence for computation changes.
5. Check desktop and mobile behavior when UI changes.
6. Update documentation when behavior or assumptions change.

Changes affecting bearing conventions, coordinate reference systems, datum transformations, area, traverse adjustment or PDF physical scale require domain review before production use.
