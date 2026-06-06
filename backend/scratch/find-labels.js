const fs = require('fs');
const html = fs.readFileSync('gemini-dom.html', 'utf8');
const matches = [...html.matchAll(/aria-label="([^"]+)"/g)];
const uniqueLabels = [...new Set(matches.map(m => m[1]))].sort();
console.log("=== ARIA LABELS ===");
console.log(uniqueLabels.join('\n'));

const dataTestIds = [...html.matchAll(/data-test-id="([^"]+)"/g)];
const uniqueDataTestIds = [...new Set(dataTestIds.map(m => m[1]))].sort();
console.log("\n=== DATA TEST IDS ===");
console.log(uniqueDataTestIds.join('\n'));

const buttonTitles = [...html.matchAll(/title="([^"]+)"/g)];
const uniqueTitles = [...new Set(buttonTitles.map(m => m[1]))].sort();
console.log("\n=== TITLES ===");
console.log(uniqueTitles.join('\n'));
