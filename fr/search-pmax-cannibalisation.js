/**
 * Cannibalisation Search / Performance Max
 * Par Pierre Bordier — https://pierrebordier.com
 *
 * Performance Max et vos campagnes Search se disputent les mêmes requêtes,
 * et Google ne fournit aucun rapport qui les mette côte à côte. Ce script
 * croise les termes de recherche exacts de vos campagnes PMax avec les termes
 * de recherche et les mots-clés de vos campagnes Search, puis liste les
 * requêtes communes avec la performance de chaque côté (clics, coût,
 * conversions, taux de conversion, CPA). Lecture seule : il ne modifie
 * rien, il vous dit où regarder.
 *
 * INSTALLATION
 * 1. Google Ads > Outils et paramètres > Actions groupées > Scripts > "+".
 * 2. Collez tout ce fichier, remplacez les valeurs du bloc CONFIG.
 * 3. Créez un Google Sheet vide et copiez son URL dans SPREADSHEET_URL
 *    (le script écrase deux onglets : "Chevauchements" et "Termes PMax").
 * 4. "Aperçu" pour un premier test, puis "Enregistrer".
 * 5. Planifiez une exécution hebdomadaire.
 *
 * COMMENT LIRE LE RÉSULTAT
 * - Une ligne = un terme de recherche PMax qui existe aussi côté Search, ou
 *   qui contient votre marque. La comparaison se fait sur la requête entière,
 *   sans tenir compte des majuscules, des accents ni de la ponctuation.
 * - "Mot-clé identique" : un mot-clé Search actif a le même texte que le
 *   terme. Si PMax diffuse quand même, vérifiez en premier le budget, l'Ad
 *   Rank et le ciblage (zone, langue, audience) de la campagne Search.
 * - "Verdict" : comparaison du taux de conversion des deux côtés. Il n'est
 *   rendu que si chaque côté atteint MIN_VERDICT_CLICKS clics. En dessous, le
 *   script l'écrit : "Doublon, trop peu de clics".
 *
 * LIMITES CONNUES
 * - Google ne montre pas les requêtes trop rares, par confidentialité : les
 *   totaux sont inférieurs à ceux de la campagne.
 * - Une variante proche ("agence ads genève" et "agence google ads genève")
 *   compte comme une autre requête : elle n'est pas rapprochée.
 * - Seuls les termes ayant reçu au moins un clic sont comparés, pour garder
 *   un temps d'exécution raisonnable sur les gros comptes.
 * - Les exclusions PMax se posent dans la campagne, au niveau du compte, ou
 *   avec les exclusions de marque : le script ne les pose pas, il vous donne
 *   la liste.
 */

const CONFIG = {
  // URL d'un Google Sheet VIDE créé au préalable.
  SPREADSHEET_URL: 'https://docs.google.com/spreadsheets/d/VOTRE_ID_ICI/edit',

  // Adresses destinataires du résumé. [] pour ne rien envoyer.
  EMAIL_RECIPIENTS: ['vous@exemple.com'],

  // Période analysée : LAST_7_DAYS, LAST_14_DAYS, LAST_30_DAYS, LAST_MONTH...
  DATE_RANGE: 'LAST_30_DAYS',

  // Termes de marque. Tout terme PMax qui en contient un est signalé
  // "Marque", même s'il n'existe pas côté Search.
  BRAND_TERMS: ['votremarque'],

  // Termes PMax ignorés en dessous de ce nombre de clics (1 minimum).
  MIN_PMAX_CLICKS: 1,

  // Clics nécessaires de CHAQUE côté pour comparer les taux de conversion.
  MIN_VERDICT_CLICKS: 10,

  // Nombre de lignes dans l'e-mail (le Sheet contient tout).
  EMAIL_TOP_N: 15,
};

const VERDICT = {
  BRAND: 'Marque dans PMax',
  NO_SEARCH_CLICK: 'Mot-clé identique sans clic Search',
  TOO_FEW: 'Doublon, trop peu de clics',
  SEARCH_BETTER: 'Search convertit mieux',
  PMAX_BETTER: 'PMax convertit mieux',
  SIMILAR: 'Doublon, performance équivalente',
};

function main() {
  const spreadsheet = openConfiguredSpreadsheet_();
  const pmaxCampaigns = getPmaxCampaigns_();
  if (pmaxCampaigns.length === 0) {
    Logger.log('Aucune campagne Performance Max active. Fin du script.');
    return;
  }

  Logger.log('Lecture des mots-clés Search actifs...');
  const keywordIndex = getSearchKeywords_();
  Logger.log('Lecture des termes de recherche Search...');
  const searchTerms = getSearchTerms_();
  Logger.log(Object.keys(searchTerms).length + ' termes Search avec clics, ' + Object.keys(keywordIndex).length + ' mots-clés actifs.');

  const pmaxTerms = [];
  const failures = [];
  pmaxCampaigns.forEach((campaign) => {
    try {
      getPmaxTerms_(campaign).forEach((term) => pmaxTerms.push(term));
    } catch (e) {
      failures.push(campaign.name);
      Logger.log('[PMax] échec pour "' + campaign.name + '" : ' + e);
    }
  });
  // Aucune campagne lisible : mieux vaut une erreur qu'un rapport vide.
  if (failures.length === pmaxCampaigns.length) {
    throw new Error('Aucune campagne PMax n’a pu être lue. Voir les journaux.');
  }
  Logger.log(pmaxTerms.length + ' termes PMax lus.');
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

  writeSheet_(spreadsheet, 'Chevauchements', [
    'Campagne PMax', 'Terme de recherche', 'Marque', 'Mot-clé identique', 'Type de correspondance', 'Campagnes Search',
    'PMax impr.', 'PMax clics', 'PMax coût', 'PMax conv.', 'PMax taux conv.', 'PMax CPA',
    'Search impr.', 'Search clics', 'Search coût', 'Search conv.', 'Search taux conv.', 'Search CPA',
    'Verdict', 'Piste',
  ], overlaps.map(overlapToRow_));

  writeSheet_(spreadsheet, 'Termes PMax', [
    'Campagne', 'Terme de recherche', 'Impressions', 'Clics', 'Coût', 'Conversions', 'Verdict',
  ], termRows);

  sendSummaryEmail_(spreadsheet, pmaxCampaigns, pmaxTerms, overlaps, failures);
  Logger.log('Terminé. ' + overlaps.length + ' ligne(s) à examiner. Sheet : ' + spreadsheet.getUrl());
}

// ---------- Lecture du compte ----------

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

// Mots-clés Search actifs, indexés par texte normalisé.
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

// Termes de recherche Search avec au moins un clic, additionnés par requête.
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

// Termes exacts d'une campagne PMax. Ne pas ajouter de champ segments.keyword.*
// ici : Google retire alors les données Performance Max du résultat.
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

// ---------- Rapprochement ----------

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
    hint = 'Ajouter la marque aux exclusions de marque de la campagne PMax et la laisser à Search.';
  } else if (!found) {
    verdict = VERDICT.NO_SEARCH_CLICK;
    hint = 'Le mot-clé existe mais ne reçoit aucun clic sur cette requête : vérifier budget, Ad Rank et ciblage.';
  } else if (term.clicks < CONFIG.MIN_VERDICT_CLICKS || search.clicks < CONFIG.MIN_VERDICT_CLICKS) {
    verdict = VERDICT.TOO_FEW;
    hint = 'Pas assez de clics pour comparer : allonger DATE_RANGE ou attendre.';
  } else if (searchRate > pmaxRate * 1.2) {
    verdict = VERDICT.SEARCH_BETTER;
    hint = 'Exclure ce terme de PMax (négatif de campagne ou de compte) et garder le mot-clé Search.';
  } else if (pmaxRate > searchRate * 1.2) {
    verdict = VERDICT.PMAX_BETTER;
    hint = 'Vérifier annonces et page du mot-clé Search, ou laisser ce terme à PMax.';
  } else {
    verdict = VERDICT.SIMILAR;
    hint = 'Choisir un seul canal pour ce terme afin de simplifier l’attribution.';
  }

  return { pmax: term, search: search, brand: brand, identical: identical, pmaxRate: pmaxRate, searchRate: searchRate, verdict: verdict, hint: hint };
}

// Minuscules, sans accents ni ponctuation, espaces simples.
function normalise_(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

// ---------- Sorties ----------

function overlapToRow_(o) {
  const p = o.pmax;
  const s = o.search;
  return [
    p.campaign, asText_(p.text), o.brand ? 'oui' : '', o.identical.length ? 'oui' : '',
    o.identical.map((k) => k.matchType).filter(uniq_).join(', '),
    Object.keys(s.campaigns).concat(o.identical.map((k) => k.campaign)).filter(uniq_).join(' | '),
    p.impressions, p.clicks, round_(p.cost), round_(p.conversions), pct_(o.pmaxRate), cpa_(p.cost, p.conversions),
    s.impressions, s.clicks, round_(s.cost), round_(s.conversions), s.clicks ? pct_(o.searchRate) : 'n/d', cpa_(s.cost, s.conversions),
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
  const today = new Date().toLocaleDateString('fr-CH');

  const shared = overlaps.filter((o) => o.search.clicks > 0);
  const sharedClicks = shared.reduce((sum, o) => sum + o.pmax.clicks, 0);
  const sharedCost = shared.reduce((sum, o) => sum + o.pmax.cost, 0);
  const brandRows = overlaps.filter((o) => o.brand);
  const brandCost = brandRows.reduce((sum, o) => sum + o.pmax.cost, 0);
  const searchBetter = overlaps.filter((o) => o.verdict === VERDICT.SEARCH_BETTER).length;

  let body = 'Cannibalisation Search / PMax - ' + today + '\n';
  body += 'Compte : ' + account.getName() + ' (' + account.getCustomerId() + ')\n';
  body += 'Période : ' + CONFIG.DATE_RANGE + '\n\n';
  if (failures.length > 0) {
    body += 'ATTENTION, campagne(s) non lue(s) : ' + failures.join(', ') + '\n\n';
  }
  body += campaigns.length + ' campagne(s) PMax, ' + pmaxTerms.length + ' terme(s) analysé(s)\n';
  body += shared.length + ' terme(s) avec des clics des deux côtés : ' + sharedClicks + ' clics PMax, ' + round_(sharedCost) + ' ' + currency + '\n';
  body += brandRows.length + ' terme(s) de marque dans PMax : ' + round_(brandCost) + ' ' + currency + '\n';
  body += searchBetter + ' terme(s) où Search convertit mieux\n\n';

  if (overlaps.length > 0) {
    body += 'Top ' + Math.min(CONFIG.EMAIL_TOP_N, overlaps.length) + ' (par clics PMax) :\n';
    overlaps.slice(0, CONFIG.EMAIL_TOP_N).forEach((o) => {
      body += '- ' + o.pmax.text + ' : PMax ' + o.pmax.clicks + ' clics / ' + pct_(o.pmaxRate) + ' conv.'
        + ' vs Search ' + o.search.clicks + ' clics' + (o.search.clicks ? ' / ' + pct_(o.searchRate) + ' conv.' : '')
        + ' -> ' + o.verdict + (o.identical.length ? ' (mot-clé identique)' : '') + '\n';
    });
    body += '\n';
  }
  body += 'Détail complet : ' + spreadsheet.getUrl();

  MailApp.sendEmail({
    to: CONFIG.EMAIL_RECIPIENTS.join(','),
    subject: 'Cannibalisation Search / PMax - ' + today + ' - ' + shared.length + ' terme(s) en commun',
    body: body,
  });
}

// ---------- Utilitaires ----------

function openConfiguredSpreadsheet_() {
  if (!CONFIG.SPREADSHEET_URL || CONFIG.SPREADSHEET_URL.indexOf('VOTRE_ID_ICI') !== -1) {
    throw new Error("CONFIG.SPREADSHEET_URL n'est pas configuré. Créez un Google Sheet vide et copiez son URL en haut du script.");
  }
  return SpreadsheetApp.openByUrl(CONFIG.SPREADSHEET_URL);
}

// L'API renvoie parfois les nombres sous forme de texte.
function num_(value) {
  return Number(value) || 0;
}

// Empêche Sheets de lire un terme comme une formule (ex. "+41 22...").
function asText_(text) {
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function round_(n) {
  return Math.round((n || 0) * 100) / 100;
}

function pct_(rate) {
  return (Math.round(rate * 1000) / 10) + ' %';
}

function cpa_(cost, conversions) {
  return cost && conversions ? round_(cost / conversions) : 'n/d';
}

function uniq_(value, index, arr) {
  return arr.indexOf(value) === index;
}
