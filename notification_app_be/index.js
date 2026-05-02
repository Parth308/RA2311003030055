const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const { Log } = require('../logging_middleware');
const { getTopNotifications } = require('./service');

// ─── Configuration ────────────────────────────────────────────────────────
const TOP_N = 10;

// ─── Display helpers ──────────────────────────────────────────────────────
const SEP  = '='.repeat(70);
const LINE = '-'.repeat(70);

function printResults(result) {
    console.log('\n' + SEP);
    console.log('       TOP 10 PRIORITY NOTIFICATIONS');
    console.log(SEP);

    if (result.topNotifications.length === 0) {
        console.log('\n  No notifications found.\n');
    } else {
        for (const n of result.topNotifications) {
            // Rank + type header
            const typeTag = n.Type.padEnd(10);
            console.log(
                `\nRank ${String(n.rank).padStart(2)} | ` +
                `Type: ${typeTag} | ` +
                `Score: ${n.priorityScore} | ` +
                `ID: ${n.ID}`
            );
            // Message (indented)
            console.log(`         "${n.Message}"`);
            // Timestamp
            console.log(`         ${n.Timestamp}`);
        }
    }

    console.log('\n' + LINE);
    console.log(`   Total notifications fetched : ${result.total}`);
    console.log(`   Notifications returned      : ${result.returned}`);
    console.log(SEP + '\n');
}

// ─── Main ─────────────────────────────────────────────────────────────────
async function main() {
    Log('backend', 'info', 'service', 'Campus Notification Service started');

    try {
        const result = await getTopNotifications(TOP_N);

        printResults(result);

        // Also export as JSON for easy integration / screenshot evidence
        const output = JSON.stringify(result, null, 2);
        
        // Write the output to output.json
        const fs = require('fs');
        const path = require('path');
        fs.writeFileSync(path.join(__dirname, 'output.json'), output, 'utf8');

        console.log('── JSON Output (for submission) ──────────────────────────────────\n');
        console.log(output);
        console.log('\n' + SEP);

        Log('backend', 'info', 'service',
            `Done. Returned top ${result.returned} of ${result.total} notifications.`);

        return result;

    } catch (error) {
        Log('backend', 'fatal', 'service',
            `Notification service failed: ${error.message}`);
        process.exit(1);
    }
}

main();
