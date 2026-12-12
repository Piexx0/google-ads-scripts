# Free Google Ads scripts (read-only)

Four Google Ads scripts I install on the accounts I manage. They read the account, **change nothing**, and email you (or fill a Google Sheet) with what the interface does not show.

By [Pierre Bordier](https://pierrebordier.com), freelance Google Ads consultant in Geneva. Each script has a full page with the problem it solves, the settings and a sample of what you receive.

| Script | What it does | Run | Page |
|---|---|---|---|
| [Budget pacing alert](en/budget-pacing-alert.js) | An email when month-to-date spend runs ahead of budget, when the end-of-month projection drifts, or when yesterday spiked. | Daily | [Google Ads budget pacing script](https://pierrebordier.com/en/resources/scripts/budget-pacing-alert) |
| [Change history report](en/change-history-report.js) | Who paused what, when, and from which tool: status and budget changes, auto-applied recommendations included. | Weekly or daily | [Google Ads change history script](https://pierrebordier.com/en/resources/scripts/change-history-report) |
| [Performance Max search terms](en/pmax-insights-report.js) | What your Performance Max campaigns really serve: search categories and placements, exported to a Google Sheet every week. | Weekly | [Performance Max search terms script](https://pierrebordier.com/en/resources/scripts/performance-max-search-terms) |
| [Search / Performance Max cannibalisation](en/search-pmax-cannibalisation.js) | The queries Performance Max takes from your Search campaigns, with the performance on each side and a verdict per category. | Weekly | [Search vs Performance Max cannibalisation script](https://pierrebordier.com/en/resources/scripts/search-performance-max-cannibalisation) |

French versions (comments and emails in French) are in [`fr/`](fr/).

## Install

1. In Google Ads: **Tools and settings → Bulk actions → Scripts**, then **+**.
2. Paste the full script and edit the `CONFIG` block at the top.
3. Click **Preview**: the script runs without sending anything and shows its log. Authorise the requested access (Google Ads, email, Google Sheets depending on the script).
4. Click **Save**, then schedule it with the clock icon.

## Good to know

- **Read-only.** No script pauses a campaign, changes a bid or touches a budget.
- **Account level.** On a manager account (MCC), install them in each client account, or adapt them with `AdsManagerApp.accounts()`.
- **Google changes things.** Report fields occasionally get renamed. If a script logs a "field not found" error, open an issue.

## Need something specific?

A report, an alert or an automation specific to your account is the kind of thing I set up during a [free Google Ads audit](https://pierrebordier.com/audit-google-ads-gratuit).

---

## En français

Les mêmes scripts, avec commentaires et e-mails en français, sont dans [`fr/`](fr/). Chaque script a sa page détaillée : [scripts Google Ads gratuits](https://pierrebordier.com/ressources/scripts).

## License

[MIT](LICENSE): use, adapt and share them freely, keeping the copyright notice.
