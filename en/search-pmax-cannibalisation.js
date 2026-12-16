/**
 * Search / Performance Max cannibalisation
 * By Pierre Bordier — https://pierrebordier.com
 *
 * Performance Max and your Search campaigns compete for the same queries,
 * and Google gives you no report that puts them side by side. This script
 * matches the exact search terms of your PMax campaigns against the search
 * terms and keywords of your Search campaigns, then lists the shared queries
 * with the performance on each side (clicks, cost, conversions, conversion
 * rate, CPA). Read-only: it changes nothing, it tells you where to look.
 *
 * INSTALLATION
 * 1. Google Ads > Tools and settings > Bulk actions > Scripts > "+".
 * 2. Paste this whole file, replace the values in the CONFIG block.
 * 3. Create an empty Google Sheet and copy its URL into SPREADSHEET_URL
 *    (the script overwrites two tabs: "Overlaps" and "PMax terms").
 * 4. "Preview" for a first test, then "Save".
 * 5. Schedule a weekly run.
 *
 * HOW TO READ THE OUTPUT
 * - One row = one PMax search term that also exists on the Search side, or
 *   that contains your brand. The whole query is compared, ignoring case,
 *   accents and punctuation.
 * - "Identical keyword": an active Search keyword has the same text as the
 *   term. If PMax still serves, first check the budget, the Ad Rank and the
 *   targeting (location, language, audience) of the Search campaign.
 * - "Verdict": comparison of the conversion rate on both sides. It is only
 *   given when each side reaches MIN_VERDICT_CLICKS clicks. Below that, the
 *   script says so: "Duplicate, too few clicks".
 *
 * KNOWN LIMITS
 * - Google hides queries that are too rare, for privacy: totals are lower
 *   than those of the campaign.
 * - A close variant ("ads agency geneva" and "google ads agency geneva")
 *   counts as another query: it is not matched.
 * - Only terms with at least one click are compared, to keep the run time
 *   reasonable on large accounts.
 * - PMax exclusions are set in the campaign, at account level, or with brand
 *   exclusions: the script does not set them, it gives you the list.
 */

const CONFIG = {
  // URL of an EMPTY Google Sheet created beforehand.
  SPREADSHEET_URL: 'https://docs.google.com/spreadsheets/d/YOUR_ID_HERE/edit',

  // Recipients of the summary. [] to send nothing.
  EMAIL_RECIPIENTS: ['you@company.com'],

  // Period analysed: LAST_7_DAYS, LAST_14_DAYS, LAST_30_DAYS, LAST_MONTH...
  DATE_RANGE: 'LAST_30_DAYS',

  // Brand terms. Any PMax term containing one is flagged "Brand", even when
  // it does not exist on the Search side.
  BRAND_TERMS: ['yourbrand'],

  // PMax terms below this number of clicks are ignored (1 minimum).
  MIN_PMAX_CLICKS: 1,

  // Clicks needed on EACH side to compare conversion rates.
  MIN_VERDICT_CLICKS: 10,

  // Number of rows in the email (the Sheet holds everything).
  EMAIL_TOP_N: 15,
};

const VERDICT = {
  BRAND: 'Brand in PMax',
  NO_SEARCH_CLICK: 'Identical keyword with no Search clicks',
  TOO_FEW: 'Duplicate, too few clicks',
  SEARCH_BETTER: 'Search converts better',
  PMAX_BETTER: 'PMax converts better',
  SIMILAR: 'Duplicate, similar performance',
};

function main() {
  const spreadsheet = openConfiguredSpreadsheet_();
  const pmaxCampaigns = getPmaxCampaigns_();
  if (pmaxCampaigns.length === 0) {
    Logger.log('No active Performance Max campaign. Exiting.');
    return;
  }

  Logger.log('Reading active Search keywords...');
  const keywordIndex = getSearchKeywords_();
  Logger.log('Reading Search search terms...');
  const searchTerms = getSearchTerms_();
  Logger.log(Object.keys(searchTerms).length + ' Search terms with clicks, ' + Object.keys(keywordIndex).length + ' active keywords.');

  const pmaxTerms = [];
  const failures = [];
  pmaxCampaigns.forEach((campaign) => {
    try {
      getPmaxTerms_(campaign).forEach((term) => pmaxTerms.push(term));
    } catch (e) {
      failures.push(campaign.name);
      Logger.log('[PMax] failed for "' + campaign.name + '": ' + e);
    }
  });
  // No readable campaign: an error is better than an empty report.
  if (failures.length === pmaxCampaigns.length) {
    throw new Error('No PMax campaign could be read. See the logs.');
  }
  Logger.log(pmaxTerms.length + ' PMax terms read.');
  pmaxTerms.sort((a, b) => b.clicks - a.clicks);

  const overlaps = [];
  const termRows = [];
  pmaxTerms.forEach((term) => {
    const analysis = analyseTerm_(term, searchTerms, keywordIndex);
    termRows.push([
      term.campaign, asText_(term.text), term.impressions, term.clicks, round_(term.cost), round_(term.conversions),
      analysis ? analysis.verdict : '',
    ]);
    if (analysis) overlaps.push(analysis);
  });

  writeSheet_(spreadsheet, 'Overlaps', [
    'PMax campaign', 'Search term', 'Brand', 'Identical keyword', 'Match type', 'Search campaigns',
    'PMax impr.', 'PMax clicks', 'PMax cost', 'PMax conv.', 'PMax conv. rate', 'PMax CPA',
    'Search impr.', 'Search clicks', 'Search cost', 'Search conv.', 'Search conv. rate', 'Search CPA',
    'Verdict', 'Suggestion',
  ], overlaps.map(overlapToRow_));

  writeSheet_(spreadsheet, 'PMax terms', [
    'Campaign', 'Search term', 'Impressions', 'Clicks', 'Cost', 'Conversions', 'Verdict',
  ], termRows);

  sendSummaryEmail_(spreadsheet, pmaxCampaigns, pmaxTerms, overlaps, failures);
  Logger.log('Done. ' + overlaps.length + ' row(s) to review. Sheet: ' + spreadsheet.getUrl());
}

// ---------- Reading the account ----------

function getPmaxCampaigns_() {
  const out = [];
  const rows = AdsApp.search(`
    SELECT campaign.id, campaign.name
    FROM campaign
    WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      AND campaign.status = 'ENABLED'
  `);
  while (rows.hasNext()) {
    const row = rows.next();
    out.push({ id: row.campaign.id, name: row.campaign.name });
  }
  return out;
}

// Active Search keywords, indexed by normalised text.
function getSearchKeywords_() {
  const index = {};
  const rows = AdsApp.search(`
    SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type,
           campaign.name, ad_group.name
    FROM keyword_view
    WHERE campaign.advertising_channel_type = 'SEARCH'
      AND campaign.status = 'ENABLED'
      AND ad_group.status = 'ENABLED'
      AND ad_group_criterion.status = 'ENABLED'
      AND ad_group_criterion.negative = FALSE
  `);
  while (rows.hasNext()) {
    const row = rows.next();
    const kw = row.adGroupCriterion.keyword;
    const key = normalise_(kw.text);
    if (!key) continue;
    if (!index[key]) index[key] = [];
    index[key].push({ matchType: kw.matchType, campaign: row.campaign.name });
  }
  return index;
}

// Search search terms with at least one click, summed by query.
function getSearchTerms_() {
  const terms = {};
  const rows = AdsApp.search(`
    SELECT search_term_view.search_term, campaign.name,
           metrics.impressions, metrics.clicks, metrics.cost_micros,
           metrics.conversions
    FROM search_term_view
    WHERE campaign.advertising_channel_type = 'SEARCH'
      AND campaign.status = 'ENABLED'
      AND segments.date DURING ${CONFIG.DATE_RANGE}
      AND metrics.clicks > 0
  `);
  while (rows.hasNext()) {
    const row = rows.next();
    const key = normalise_(row.searchTermView.searchTerm);
    if (!key) continue;
    if (!terms[key]) terms[key] = { impressions: 0, clicks: 0, cost: 0, conversions: 0, campaigns: {} };
    const t = terms[key];
    t.impressions += num_(row.metrics.impressions);
    t.clicks += num_(row.metrics.clicks);
    t.cost += num_(row.metrics.costMicros) / 1e6;
    t.conversions += num_(row.metrics.conversions);
    t.campaigns[row.campaign.name] = true;
  }
  return terms;
}

// Exact terms of one PMax campaign. Do not add any segments.keyword.* field
// here: Google then drops Performance Max data from the result.
function getPmaxTerms_(campaign) {
  const out = [];
  const rows = AdsApp.search(`
    SELECT campaign_search_term_view.search_term,
           metrics.impressions, metrics.clicks, metrics.cost_micros,
           metrics.conversions
    FROM campaign_search_term_view
    WHERE campaign.id = ${campaign.id}
      AND segments.date DURING ${CONFIG.DATE_RANGE}
      AND metrics.clicks >= ${Math.max(1, CONFIG.MIN_PMAX_CLICKS)}
  `);
  while (rows.hasNext()) {
    const row = rows.next();
    const text = row.campaignSearchTermView.searchTerm;
    if (!text) continue;
    out.push({
      campaign: campaign.name,
      text: text,
      key: normalise_(text),
      impressions: num_(row.metrics.impressions),
      clicks: num_(row.metrics.clicks),
      cost: num_(row.metrics.costMicros) / 1e6,
      conversions: num_(row.metrics.conversions),
    });
  }
  return out;
}

// ---------- Matching ----------

function analyseTerm_(term, searchTerms, keywordIndex) {
  const brand = CONFIG.BRAND_TERMS.map(normalise_).some((b) => b && term.key.indexOf(b) !== -1);
  const identical = keywordIndex[term.key] || [];
  const found = searchTerms[term.key];
  if (!brand && !found && identical.length === 0) return null;

  const search = found || { impressions: 0, clicks: 0, cost: 0, conversions: 0, campaigns: {} };
  const pmaxRate = term.clicks ? term.conversions / term.clicks : 0;
  const searchRate = search.clicks ? search.conversions / search.clicks : 0;

  let verdict;
  let hint;
  if (brand) {
    verdict = VERDICT.BRAND;
    hint = 'Add the brand to the PMax campaign brand exclusions and leave it to Search.';
  } else if (!found) {
    verdict = VERDICT.NO_SEARCH_CLICK;
    hint = 'The keyword exists but gets no click on this query: check budget, Ad Rank and targeting.';
  } else if (term.clicks < CONFIG.MIN_VERDICT_CLICKS || search.clicks < CONFIG.MIN_VERDICT_CLICKS) {
    verdict = VERDICT.TOO_FEW;
    hint = 'Not enough clicks to compare: extend DATE_RANGE or wait.';
  } else if (searchRate > pmaxRate * 1.2) {
    verdict = VERDICT.SEARCH_BETTER;
    hint = 'Exclude this term from PMax (campaign or account negative) and keep the Search keyword.';
  } else if (pmaxRate > searchRate * 1.2) {
    verdict = VERDICT.PMAX_BETTER;
    hint = 'Check the ads and landing page of the Search keyword, or leave this term to PMax.';
  } else {
    verdict = VERDICT.SIMILAR;
    hint = 'Pick a single channel for this term to simplify attribution.';
  }

  return { pmax: term, search: search, brand: brand, identical: identical, pmaxRate: pmaxRate, searchRate: searchRate, verdict: verdict, hint: hint };
}

// Lowercase, no accents or punctuation, single spaces.
function normalise_(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

// ---------- Output ----------

function overlapToRow_(o) {
  const p = o.pmax;
  const s = o.search;
  return [
    p.campaign, asText_(p.text), o.brand ? 'yes' : '', o.identical.length ? 'yes' : '',
    o.identical.map((k) => k.matchType).filter(uniq_).join(', '),
    Object.keys(s.campaigns).concat(o.identical.map((k) => k.campaign)).filter(uniq_).join(' | '),
    p.impressions, p.clicks, round_(p.cost), round_(p.conversions), pct_(o.pmaxRate), cpa_(p.cost, p.conversions),
    s.impressions, s.clicks, round_(s.cost), round_(s.conversions), s.clicks ? pct_(o.searchRate) : 'n/a', cpa_(s.cost, s.conversions),
    o.verdict, o.hint,
  ];
}

function writeSheet_(spreadsheet, sheetName, headers, rows) {
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) sheet = spreadsheet.insertSheet(sheetName);
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  if (rows.length > 0) sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  sheet.autoResizeColumns(1, headers.length);
}

function sendSummaryEmail_(spreadsheet, campaigns, pmaxTerms, overlaps, failures) {
  if (!CONFIG.EMAIL_RECIPIENTS || CONFIG.EMAIL_RECIPIENTS.length === 0) return;
  const account = AdsApp.currentAccount();
  const currency = account.getCurrencyCode();
  const today = new Date().toLocaleDateString('en-GB');

  const shared = overlaps.filter((o) => o.search.clicks > 0);
  const sharedClicks = shared.reduce((sum, o) => sum + o.pmax.clicks, 0);
  const sharedCost = shared.reduce((sum, o) => sum + o.pmax.cost, 0);
  const brandRows = overlaps.filter((o) => o.brand);
  const brandCost = brandRows.reduce((sum, o) => sum + o.pmax.cost, 0);
  const searchBetter = overlaps.filter((o) => o.verdict === VERDICT.SEARCH_BETTER).length;

  let body = 'Search / PMax cannibalisation - ' + today + '\n';
  body += 'Account: ' + account.getName() + ' (' + account.getCustomerId() + ')\n';
  body += 'Period: ' + CONFIG.DATE_RANGE + '\n\n';
  if (failures.length > 0) {
    body += 'WARNING, campaign(s) not read: ' + failures.join(', ') + '\n\n';
  }
  body += campaigns.length + ' PMax campaign(s), ' + pmaxTerms.length + ' term(s) analysed\n';
  body += shared.length + ' term(s) with clicks on both sides: ' + sharedClicks + ' PMax clicks, ' + round_(sharedCost) + ' ' + currency + '\n';
  body += brandRows.length + ' brand term(s) in PMax: ' + round_(brandCost) + ' ' + currency + '\n';
  body += searchBetter + ' term(s) where Search converts better\n\n';

  if (overlaps.length > 0) {
    body += 'Top ' + Math.min(CONFIG.EMAIL_TOP_N, overlaps.length) + ' (by PMax clicks):\n';
    overlaps.slice(0, CONFIG.EMAIL_TOP_N).forEach((o) => {
      body += '- ' + o.pmax.text + ': PMax ' + o.pmax.clicks + ' clicks / ' + pct_(o.pmaxRate) + ' conv.'
        + ' vs Search ' + o.search.clicks + ' clicks' + (o.search.clicks ? ' / ' + pct_(o.searchRate) + ' conv.' : '')
        + ' -> ' + o.verdict + (o.identical.length ? ' (identical keyword)' : '') + '\n';
    });
    body += '\n';
  }
  body += 'Full detail: ' + spreadsheet.getUrl();

  MailApp.sendEmail({
    to: CONFIG.EMAIL_RECIPIENTS.join(','),
    subject: 'Search / PMax cannibalisation - ' + today + ' - ' + shared.length + ' shared term(s)',
    body: body,
  });
}

// ---------- Helpers ----------

function openConfiguredSpreadsheet_() {
  if (!CONFIG.SPREADSHEET_URL || CONFIG.SPREADSHEET_URL.indexOf('YOUR_ID_HERE') !== -1) {
    throw new Error("CONFIG.SPREADSHEET_URL is not set. Create an empty Google Sheet and copy its URL at the top of the script.");
  }
  return SpreadsheetApp.openByUrl(CONFIG.SPREADSHEET_URL);
}

// The API sometimes returns numbers as text.
function num_(value) {
  return Number(value) || 0;
}

// Stops Sheets from reading a term as a formula (e.g. "+41 22...").
function asText_(text) {
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function round_(n) {
  return Math.round((n || 0) * 100) / 100;
}

function pct_(rate) {
  return (Math.round(rate * 1000) / 10) + '%';
}

function cpa_(cost, conversions) {
  return cost && conversions ? round_(cost / conversions) : 'n/a';
}

function uniq_(value, index, arr) {
  return arr.indexOf(value) === index;
}
