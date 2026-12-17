# Project and budget data

The tracker reads `src/data/transparency.json`. Each record links to its official publication and carries the date the source was checked. Project announcements also carry their publication date. The same snapshot powers the project directory, budget tracker, politician profiles, and `GET /api/transparency`.

## Refresh

From the repository root, using Python 3.12:

```sh
python -m pip install -r scraper/requirements-transparency.txt
python scraper/scrape_transparency.py
npm run build
```

Restart the Node server after rebuilding. Run the importer before publishing a new build. It uses Scrapling to retrieve allowlisted government documents and parse HTML. PyPDF extracts the numeric appropriations from official PDFs.

For DPWH pages that return HTTP 200 and load details in JavaScript, run `python -m playwright install chromium` once and add `--render-dpwh` to the refresh command.

A partial refresh returns exit code 1 and identifies the failed sources on stderr. Validated entries are saved atomically. Unavailable sources keep their previous checked records and observation dates. An offline replay can use saved publisher responses named `bantay-<feed-id>.source` with `--captures <directory> --observed-on YYYY-MM-DD`. The observation date should match when the publication was captured.

## Coverage and interpretation

- DPWH records use the contract cost, accomplishment, and status on the same contract detail page. The initial DPWH entries were checked against the public portal records. When a publisher blocks direct retrieval or serves a page without contract data, the scraper preserves the checked entries.
- Cebu Province, Presidential Communications Office, Quezon City, and Pasig City updates document specific project milestones. Each profile association records the named official’s documented action. The initial PCO entries were checked against their published articles.
- FY 2026 budgets use the DBM General Appropriations Act, Cebu’s General Fund announcement, and the original Quezon City and Pasig annual appropriations. The amounts describe institutional budgets. The Senate and House appropriations apply to the chambers as institutions.
- Figures such as missing progress percentages, obligations, disbursements, and audited actual costs are shown only when supported. Currency amounts use integer centavos and preserve the publisher’s precision or qualifier. The site makes no nationwide coverage or personal spending estimate.

To add coverage, register an official source in `scrape_transparency.py`, verify its identifiers and field definitions against the publisher, and include a politician ID only when the publication or the office’s budget establishes a documented relationship.
