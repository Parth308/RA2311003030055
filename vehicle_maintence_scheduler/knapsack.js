const { Log } = require('../logging_middleware');

// Main Function: Knapsack Algorithm for Task Scheduling
function knapsack(tasks, budgetHours) {
    const n = tasks.length;
    const capacity = budgetHours;

    Log('backend', 'debug', 'domain', `Running knapsack: ${n} tasks, ${capacity} hour budget`);

    // dp[i][w] = max impact using first i tasks with w hours available
    // Using 1D DP for space efficiency: dp[w] = max impact with w hours
    const dp = new Array(capacity + 1).fill(0);

    // Track which tasks were selected (for backtracking)
    // keep[i][w] = true if task i was included in optimal solution for capacity w
    const keep = Array.from({ length: n }, () => new Array(capacity + 1).fill(false));

    for (let i = 0; i < n; i++) {
        const duration = tasks[i].Duration;
        const impact = tasks[i].Impact;

        // Traverse backwards to avoid using same task twice (0/1 knapsack)
        for (let w = capacity; w >= duration; w--) {
            if (dp[w - duration] + impact > dp[w]) {
                dp[w] = dp[w - duration] + impact;
                keep[i][w] = true;
            }
        }
    }

    // Backtrack to find selected tasks
    const selectedTasks = [];
    let remainingCapacity = capacity;

    for (let i = n - 1; i >= 0; i--) {
        if (keep[i][remainingCapacity]) {
            selectedTasks.push(tasks[i]);
            remainingCapacity -= tasks[i].Duration;
        }
    }

    const totalImpact = dp[capacity];
    const totalDuration = selectedTasks.reduce((sum, t) => sum + t.Duration, 0);

    Log('backend', 'debug', 'domain', `Knapsack result: ${selectedTasks.length} tasks selected, impact=${totalImpact}, hours used=${totalDuration}/${capacity}`);

    return {
        selectedTasks,
        totalImpact,
        totalDuration,
        hoursRemaining: capacity - totalDuration
    };
}

module.exports = { knapsack };