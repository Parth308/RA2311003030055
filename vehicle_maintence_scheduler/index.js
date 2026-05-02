require('dotenv').config();
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { Log } = require('../logging_middleware');
const { fetchDepots, fetchVehicles, scheduleDepot } = require('./service');

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    Log('backend', 'info', 'service', 'Vehicle Maintenance Scheduler started');

    try {
        // Step 1: Fetch data
        const [depots, vehicles] = await Promise.all([fetchDepots(), fetchVehicles()]);

        Log('backend', 'info', 'service', `Data loaded: ${depots.length} depots, ${vehicles.length} vehicle tasks`);

        // Step 2: Schedule for each depot
        const results = depots.map(depot => scheduleDepot(depot, vehicles));

        // Step 3: Print results
        console.log('\n' + '='.repeat(70));
        console.log('       VEHICLE MAINTENANCE SCHEDULER - RESULTS');
        console.log('='.repeat(70) + '\n');

        let grandTotalImpact = 0;

        for (const result of results) {
            console.log(`\nDepot ${result.depotID}`);
            console.log(`   Budget       : ${result.mechanicHoursBudget} hours`);
            console.log(`   Hours Used   : ${result.totalDuration} hours`);
            console.log(`   Hours Left   : ${result.hoursRemaining} hours`);
            console.log(`   Total Impact : ${result.totalImpact}`);
            console.log(`   Tasks Selected (${result.selectedTasks.length}):`);

            for (const task of result.selectedTasks) {
                console.log(`     - TaskID: ${task.TaskID}  | Duration: ${task.Duration}h  | Impact: ${task.Impact}`);
            }

            grandTotalImpact += result.totalImpact;
        }

        console.log('\n' + '='.repeat(70));
        console.log(`   GRAND TOTAL IMPACT ACROSS ALL DEPOTS: ${grandTotalImpact}`);
        console.log('='.repeat(70) + '\n');

        Log('backend', 'info', 'service', `Scheduling complete. Grand total impact: ${grandTotalImpact}`);

        return results;

    } catch (error) {
        Log('backend', 'fatal', 'service', `Vehicle Maintenance Scheduler failed: ${error.message}`);
        process.exit(1);
    }
}

main();