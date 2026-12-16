/**
 * PMax Insights & Placements Report
 * Par Pierre Bordier — https://pierrebordier.com
 *
 * Performance Max diffuse sur des recherches et des placements
 * Display/YouTube que vous n'avez pas choisis. Ce script lit les termes de
 * recherche exacts et les placements (lecture seule, aucune modification du
 * compte) et les publie dans un Google Sheet, avec un résumé envoyé par
 * e-mail.
 *
 * INSTALLATION
 * 1. Google Ads > Outils et paramètres > Actions groupées > Scripts > "+".
 * 2. Collez tout ce fichier, remplacez SPREADSHEET_URL et EMAIL_RECIPIENTS
 *    ci-dessous par vos propres valeurs.
 * 3. Créez d'abord un Google Sheet vide, copiez son URL dans SPREADSHEET_URL
 *    (le script crée/écrase deux onglets dedans : "Search terms" et
 *    "Placements". Ne réutilisez pas un Sheet contenant des données à
 *    garder).
 * 4. "Aperçu" pour un premier test, puis "Enregistrer".
 * 5. Planifiez l'exécution (icône horloge) : hebdomadaire est un bon
 *    rythme par défaut.
 *
 * LIMITES CONNUES
 * - Google ne montre pas les requêtes trop rares, par confidentialité : le
 *   total des termes est inférieur à celui de la campagne.
 * - Pour les placements, Google ne fournit que les impressions : ni clics,
 *   ni coût.
 * - Si Google modifie les champs disponibles sur "campaign_search_term_view"
 *   ou "performance_max_placement_view", le rapport concerné échoue : il est
 *   signalé dans l'e-mail et dans les journaux, l'autre continue. Le schéma
 *   à jour est sur
 *   https://developers.google.com/google-ads/api/fields/latest/overview
 */

const CONFIG = {
  // Collez ici l'URL d'un Google Sheet VIDE que vous avez créé au préalable.
  SPREADSHEET_URL: 'https://docs.google.com/spreadsheets/d/VOTRE_ID_ICI/edit',

  // Une ou plusieurs adresses, séparées par des virgules. Laissez [] pour
  // désactiver l'envoi d'e-mail (le Sheet sera quand même mis à jour).
  EMAIL_RECIPIENTS: ['vous@exemple.com'],

  // Période analysée à chaque exécution. Valeurs possibles : LAST_7_DAYS,
  // LAST_14_DAYS, LAST_30_DAYS, LAST_MONTH, THIS_MONTH...
  DATE_RANGE: 'LAST_30_DAYS',

  // Termes ignorés en dessous de ce nombre d'impressions. Augmentez-le sur un
  // très gros compte pour alléger le Sheet.
  MIN_IMPRESSIONS: 1,

  // Nombre de termes affichés dans le résumé e-mail (le Sheet, lui, contient
  // toujours la liste complète).
  EMAIL_TOP_N: 10,
};

function main() {
  const spreadsheet = openConfiguredSpreadsheet_();
  const campaigns = getPerformanceMaxCampaigns_();

  if (campaigns.length === 0) {
    Logger.log('Aucune campagne Performance Max active trouvée sur ce compte. Fin du script.');
    return;
  }
  Logger.log(campaigns.length + ' campagne(s) Performance Max trouvée(s) : ' + campaigns.map((c) => c.name).join(', '));

  const searchTermRows = [];
  const placementRows = [];
  const failures = [];

  campaigns.forEach((campaign) => {
    try {
      getSearchTerms_(campaign).forEach((row) => searchTermRows.push(row));
    } catch (e) {
      failures.push('Search terms, ' + campaign.name);
      Logger.log('[Search terms] échec pour la campagne "' + campaign.name + '" : ' + e);
    }
    try {
      getPlacements_(campaign).forEach((row) => placementRows.push(row));
    } catch (e) {
      failures.push('Placements, ' + campaign.name);
      Logger.log('[Placements] échec pour la campagne "' + campaign.name + '" : ' + e);
    }
  });

  // Les termes les plus coûteux en premier, toutes campagnes confondues.
  searchTermRows.sort((a, b) => b[4] - a[4] || b[2] - a[2]);
  placementRows.sort((a, b) => b[3] - a[3]);

  writeSheet_(spreadsheet, 'Search terms', [
    'Campagne', 'Terme de recherche', 'Impressions', 'Clics', 'Coût', 'Conversions', 'Valeur conv.',
  ], searchTermRows);

  writeSheet_(spreadsheet, 'Placements', [
    'Campagne', 'Type', 'Placement', 'Impressions',
  ], placementRows);

  sendSummaryEmail_(spreadsheet, campaigns, searchTermRows, placementRows, failures);

  Logger.log('Terminé. ' + searchTermRows.length + ' termes de recherche, ' + placementRows.length + ' placements. Sheet : ' + spreadsheet.getUrl());
}

function openConfiguredSpreadsheet_() {
  if (!CONFIG.SPREADSHEET_URL || CONFIG.SPREADSHEET_URL.indexOf('VOTRE_ID_ICI') !== -1) {
    throw new Error(
      "CONFIG.SPREADSHEET_URL n'est pas configuré. Créez un Google Sheet vide, copiez son URL en haut de ce script.",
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

// Termes exacts de la campagne. Ne pas ajouter de champ segments.keyword.* ici :
// Google retire alors les données Performance Max du résultat.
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

// Google ne fournit que les impressions pour cette ressource.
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
      asText_(view.displayName || view.targetUrl || '(inconnu)'),
      num_(row.metrics.impressions),
    ]);
  }
  return out;
}

// L'API renvoie parfois les nombres sous forme de texte.
function num_(value) {
  return Number(value) || 0;
}

function round_(n) {
  return Math.round(n * 100) / 100;
}

// Empêche Sheets de lire un texte comme une formule (ex. "+41 22...").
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
  const today = new Date().toLocaleDateString('fr-CH');

  let body = 'Rapport PMax Insights - ' + today + '\n';
  body += 'Compte : ' + account.getName() + ' (' + account.getCustomerId() + ')\n';
  body += 'Période : ' + CONFIG.DATE_RANGE + '\n\n';
  if (failures.length > 0) {
    body += 'ATTENTION, rapport(s) en échec : ' + failures.join(' ; ') + '\n\n';
  }
  body += campaigns.length + ' campagne(s) Performance Max analysée(s)\n';
  body += searchTermRows.length + ' terme(s) de recherche\n';
  body += placementRows.length + ' placement(s) trouvé(s)\n\n';

  if (topTerms.length > 0) {
    body += 'Top ' + topTerms.length + ' des termes de recherche (par coût) :\n';
    topTerms.forEach((row) => {
      body += '- ' + row[1].replace(/^'/, '') + ' (' + row[0] + ') : ' + row[3] + ' clics, ' + row[4] + ' ' + currency + ', ' + row[5] + ' conv.\n';
    });
    body += '\n';
  }

  body += 'Détail complet : ' + spreadsheet.getUrl();

  MailApp.sendEmail({
    to: CONFIG.EMAIL_RECIPIENTS.join(','),
    subject: 'Rapport PMax Insights - ' + today,
    body: body,
  });
}
