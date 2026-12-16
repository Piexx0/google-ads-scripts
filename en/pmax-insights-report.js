/**
 * PMax Insights & Placements Report
 * By Pierre Bordier — https://pierrebordier.com
 *
 * Performance Max serves on searches and Display/YouTube placements you did
 * not choose. This script reads the exact search terms and the placements
 * (read-only, no change to the account) and publishes them to a Google
 * Sheet, with a summary sent by email.
 *
 * INSTALLATION
 * 1. Google Ads > Tools and settings > Bulk actions > Scripts > "+".
 * 2. Paste this whole file, replace SPREADSHEET_URL and EMAIL_RECIPIENTS
 *    below with your own values.
 * 3. First create an EMPTY Google Sheet, copy its URL into SPREADSHEET_URL
 *    (the script creates/overwrites two tabs in it: "Search terms" and
 *    "Placements". Do not reuse a Sheet that holds data you want to keep).
 * 4. "Preview" for a first test, then "Save".
 * 5. Schedule it (clock icon): weekly is a good default.
 *
 * KNOWN LIMITS
 * - Google hides queries that are too rare, for privacy: the total of the
 *   terms is lower than that of the campaign.
 * - For placements, Google only provides impressions: no clicks, no cost.
 * - If Google changes the fields available on "campaign_search_term_view" or
 *   "performance_max_placement_view", the report concerned fails: it is
 *   flagged in the email and in the logs, the other one carries on. The
 *   current schema is at
 *   https://developers.google.com/google-ads/api/fields/latest/overview
 */

const CONFIG = {
  // Paste here the URL of an EMPTY Google Sheet you created beforehand.
  SPREADSHEET_URL: 'https://docs.google.com/spreadsheets/d/YOUR_ID_HERE/edit',

  // One or more addresses, comma-separated. Leave [] to disable the email
  // (the Sheet is still updated).
  EMAIL_RECIPIENTS: ['you@example.com'],

  // Period analysed on each run. Possible values: LAST_7_DAYS,
  // LAST_14_DAYS, LAST_30_DAYS, LAST_MONTH, THIS_MONTH...
  DATE_RANGE: 'LAST_30_DAYS',

  // Terms below this number of impressions are ignored. Raise it on a very
  // large account to keep the Sheet light.
  MIN_IMPRESSIONS: 1,

  // Number of terms shown in the email summary (the Sheet always holds the
  // full list).
  EMAIL_TOP_N: 10,
};

function main() {
  const spreadsheet = openConfiguredSpreadsheet_();
  const campaigns = getPerformanceMaxCampaigns_();

  if (campaigns.length === 0) {
    Logger.log('No active Performance Max campaign found on this account. Done.');
    return;
  }
  Logger.log(campaigns.length + ' Performance Max campaign(s) found: ' + campaigns.map((c) => c.name).join(', '));

  const searchTermRows = [];
  const placementRows = [];
  const failures = [];

  campaigns.forEach((campaign) => {
    try {
      getSearchTerms_(campaign).forEach((row) => searchTermRows.push(row));
    } catch (e) {
      failures.push('Search terms, ' + campaign.name);
      Logger.log('[Search terms] failed for campaign "' + campaign.name + '": ' + e);
    }
    try {
      getPlacements_(campaign).forEach((row) => placementRows.push(row));
    } catch (e) {
      failures.push('Placements, ' + campaign.name);
      Logger.log('[Placements] failed for campaign "' + campaign.name + '": ' + e);
    }
  });

  // Most expensive terms first, across all campaigns.
  searchTermRows.sort((a, b) => b[4] - a[4] || b[2] - a[2]);
  placementRows.sort((a, b) => b[3] - a[3]);

  writeSheet_(spreadsheet, 'Search terms', [
    'Campaign', 'Search term', 'Impressions', 'Clicks', 'Cost', 'Conversions', 'Conv. value',
  ], searchTermRows);

  writeSheet_(spreadsheet, 'Placements', [
    'Campaign', 'Type', 'Placement', 'Impressions',
  ], placementRows);

  sendSummaryEmail_(spreadsheet, campaigns, searchTermRows, placementRows, failures);

  Logger.log('Done. ' + searchTermRows.length + ' search terms, ' + placementRows.length + ' placements. Sheet: ' + spreadsheet.getUrl());
}

function openConfiguredSpreadsheet_() {
  if (!CONFIG.SPREADSHEET_URL || CONFIG.SPREADSHEET_URL.indexOf('YOUR_ID_HERE') !== -1) {
    throw new Error(
      "CONFIG.SPREADSHEET_URL is not set. Create an empty Google Sheet and copy its URL at the top of this script.",
    );
  }
  return SpreadsheetApp.openByUrl(CONFIG.SPREADSHEET_URL);
}

function getPerformanceMaxCampaigns_() {
  const campaigns = [];
  const rows = AdsApp.search(`
    SELECT campaign.id, campaign.name
    FROM campaign
    WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      AND campaign.status = 'ENABLED'
  `);
  while (rows.hasNext()) {
    const row = rows.next();
    campaigns.push({ id: row.campaign.id, name: row.campaign.name });
  }
  return campaigns;
}

// Exact terms of the campaign. Do not add any segments.keyword.* field here:
// Google then drops Performance Max data from the result.
function getSearchTerms_(campaign) {
  const rows = AdsApp.search(`
    SELECT
      campaign_search_term_view.search_term,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM campaign_search_term_view
    WHERE campaign.id = ${campaign.id}
      AND segments.date DURING ${CONFIG.DATE_RANGE}
      AND metrics.impressions >= ${Math.max(1, CONFIG.MIN_IMPRESSIONS)}
  `);
  const out = [];
  while (rows.hasNext()) {
    const row = rows.next();
    out.push([
      campaign.name,
      asText_(row.campaignSearchTermView.searchTerm || ''),
      num_(row.metrics.impressions),
      num_(row.metrics.clicks),
      round_(num_(row.metrics.costMicros) / 1e6),
      round_(num_(row.metrics.conversions)),
      round_(num_(row.metrics.conversionsValue)),
    ]);
  }
  return out;
}

// Google only provides impressions for this resource.
function getPlacements_(campaign) {
  const rows = AdsApp.search(`
    SELECT
      campaign.id,
      performance_max_placement_view.placement_type,
      performance_max_placement_view.display_name,
      performance_max_placement_view.target_url,
      metrics.impressions
    FROM performance_max_placement_view
    WHERE campaign.id = ${campaign.id}
      AND segments.date DURING ${CONFIG.DATE_RANGE}
  `);
  const out = [];
  while (rows.hasNext()) {
    const row = rows.next();
    const view = row.performanceMaxPlacementView;
    out.push([
      campaign.name,
      view.placementType || '',
      asText_(view.displayName || view.targetUrl || '(unknown)'),
      num_(row.metrics.impressions),
    ]);
  }
  return out;
}

// The API sometimes returns numbers as text.
function num_(value) {
  return Number(value) || 0;
}

function round_(n) {
  return Math.round(n * 100) / 100;
}

// Stops Sheets from reading a text as a formula (e.g. "+41 22...").
function asText_(text) {
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function writeSheet_(spreadsheet, sheetName, headers, rows) {
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) sheet = spreadsheet.insertSheet(sheetName);
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }
  sheet.autoResizeColumns(1, headers.length);
}

function sendSummaryEmail_(spreadsheet, campaigns, searchTermRows, placementRows, failures) {
  if (!CONFIG.EMAIL_RECIPIENTS || CONFIG.EMAIL_RECIPIENTS.length === 0) return;

  const account = AdsApp.currentAccount();
  const currency = account.getCurrencyCode();
  const topTerms = searchTermRows.slice(0, CONFIG.EMAIL_TOP_N);
  const today = new Date().toLocaleDateString('en-GB');

  let body = 'PMax Insights report - ' + today + '\n';
  body += 'Account: ' + account.getName() + ' (' + account.getCustomerId() + ')\n';
  body += 'Period: ' + CONFIG.DATE_RANGE + '\n\n';
  if (failures.length > 0) {
    body += 'WARNING, failed report(s): ' + failures.join(' ; ') + '\n\n';
  }
  body += campaigns.length + ' Performance Max campaign(s) analysed\n';
  body += searchTermRows.length + ' search term(s)\n';
  body += placementRows.length + ' placement(s) found\n\n';

  if (topTerms.length > 0) {
    body += 'Top ' + topTerms.length + ' search terms (by cost):\n';
    topTerms.forEach((row) => {
      body += '- ' + row[1].replace(/^'/, '') + ' (' + row[0] + '): ' + row[3] + ' clicks, ' + row[4] + ' ' + currency + ', ' + row[5] + ' conv.\n';
    });
    body += '\n';
  }

  body += 'Full detail: ' + spreadsheet.getUrl();

  MailApp.sendEmail({
    to: CONFIG.EMAIL_RECIPIENTS.join(','),
    subject: 'PMax Insights report - ' + today,
    body: body,
  });
}
