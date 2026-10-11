/**
 * Script: scripts/list-routes.mjs
 * Finds every route.ts or route.js under app/ and prints route audit info.
 * Node, no dependencies (uses only built-in fs/path modules).
 * Classifies each route as SAFE, UNSAFE, or UNVERIFIED.
 */

import fs from 'fs';
import path from 'path';

const APP_DIR = path.resolve('./app');

// Helper: find all route.ts/route.js under app/
function findRouteFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findRouteFiles(fullPath));
    } else if (entry.name === 'route.ts' || entry.name === 'route.js') {
      results.push(fullPath);
    }
  }
  return results;
}

// Helper: extract exported HTTP methods
function getExportedMethods(content) {
  const methods = new Set();
  const regex = /export\s+async\s+function\s+(\w+)\s*\(/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    const fname = match[1];
    if (['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'].includes(fname)) {
      methods.add(fname);
    }
  }
  return methods;
}

// Helper: check if content imports createAdminSupabaseClient
function importsAdminClient(content) {
  return /import\s+.+?\bcreateAdminSupabaseClient\b/.test(content) ||
         content.includes('createAdminSupabaseClient');
}

// Helper: check which guards are called
function findGuards(content) {
  const guards = {};
  const guardNames = [
    'requireBusinessAccess',
    'requireBusinessManagerAccess',
    'requireQotanOwner',
    'requireQotanAdmin',
    'requireAuth',
    'getCurrentUser',
  ];
  for (const name of guardNames) {
    guards[name] = new RegExp(name + '\\s*\\(').test(content);
  }
  return guards;
}

// Helper: find read lines for params/searchParams/request.json()
function findReadLines(content) {
  const lines = [];
  const rawLines = content.split('\n');
  rawLines.forEach((line, idx) => {
    const i = idx + 1;
    if (/request\.json\(\s*\)/.test(line)) {
      lines.push({ i, text: line.trim(), type: 'request.json()' });
    }
    if (/(new URL\([^)]*\)\.searchParams|searchParams\.get|searchParams\.has)/.test(line)) {
      lines.push({ i, text: line.trim(), type: 'searchParams' });
    }
    if (/(context\.params|businessId\s*=|params\s*=|searchParams\.get|searchParams\.has)/.test(line)) {
      lines.push({ i, text: line.trim(), type: 'params' });
    }
  });
  return lines;
}

// Classification logic
function classifyRoute(hasAdminClient, guards) {
  // Check if any business guard is called
  const hasBusinessGuard = guards.requireBusinessAccess || 
                           guards.requireBusinessManagerAccess ||
                           guards.requireQotanOwner ||
                           guards.requireQotanAdmin;

  // Owner route check
  const isOwnerRoute = guards.requireQotanOwner || guards.requireQotanAdmin;

  if (hasAdminClient && !hasBusinessGuard && !isOwnerRoute) {
    // Request controls business id? Check if businessId appears in the route
    // and comes from request (searchParams/params) rather than being fixed
    return 'UNVERIFIED'; // Will be assessed per route
  }

  if (hasAdminClient && hasBusinessGuard) {
    return 'SAFE';
  }

  if (isOwnerRoute) {
    return 'SAFE';
  }

  return 'UNVERIFIED';
}

// Main
const routeFiles = findRouteFiles(APP_DIR);

console.log(`Found ${routeFiles.length} route files under app/\n`);

const tableRows = [];

for (const filePath of routeFiles) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const relativePath = path.relative(APP_DIR, filePath);
  const methods = getExportedMethods(content);
  const hasAdminClient = importsAdminClient(content);
  const guards = findGuards(content);
  const readLines = findReadLines(content);
  const pathPrefix = relativePath.startsWith('app/') ? '/' + relativePath.replace('app/', '') : relativePath;

  const verdict = classifyRoute(hasAdminClient, guards);
  const businessGuardSummary = Object.entries(guards)
    .filter(([, v]) => v)
    .map(([k]) => k);

  // Determine business id source from read lines
  const businessIdLines = readLines.filter(l => l.type === 'params' || l.type === 'searchParams');
  let businessIdSource = 'unknown';
  let requestCanInfluenceBusinessId = 'unknown';
  
  if (businessIdLines.length > 0) {
    const lastLine = businessIdLines[businessIdLines.length - 1];
    businessIdSource = lastLine.text.substring(0, 80);
    // Simple heuristic: if businessId comes from searchParams or is set from URL params, 
    // the request can influence it
    if (lastLine.type === 'searchParams' || lastLine.text.includes('searchParams.get')) {
      requestCanInfluenceBusinessId = 'YES (from searchParams)';
    } else if (lastLine.type === 'params' && lastLine.text.includes('context.params')) {
      requestCanInfluenceBusinessId = 'YES (from context.params)';
    } else {
      requestCanInfluenceBusinessId = 'NO (fixed/derived)';
    }
  }

  const row = {
    path: pathPrefix,
    methods: methods.size > 0 ? Array.from(methods).join(',') : 'N/A',
    adminClient: hasAdminClient ? 'YES' : 'NO',
    guards: businessGuardSummary.length > 0 ? businessGuardSummary.join(' + ') : 'NONE',
    readLines: readLines.length > 0 ? readLines.map(r => `${r.i}:[${r.type}]${r.text.substring(0,60)}`).join('; ') : 'none',
    verdict,
    businessIdSource,
    influence: requestCanInfluenceBusinessId,
  };

  tableRows.push(row);
  
  console.log(`--- ${pathPrefix} ---`);
  console.log(`Methods: ${row.methods}`);
  console.log(`Admin client: ${row.adminClient}`);
  console.log(`Guards: ${row.guards}`);
  console.log(`Verdict: ${row.verdict}`);
  console.log(`Business id source: ${row.businessIdSource}`);
  console.log(`Request can influence: ${row.influence}`);
  console.log(`Read lines: ${row.readLines}`);
}

console.log('\n\n=== TABLE SUMMARY ===');
for (const row of tableRows) {
  console.log(`| ${row.path} | ${row.methods} | ${row.adminClient} | ${row.guards} | ${row.verdict} | ${row.businessIdSource} | ${row.influence} |`);
}