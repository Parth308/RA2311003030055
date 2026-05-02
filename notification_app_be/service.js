const axios = require('axios');
const { Log } = require('../logging_middleware');

// ─── Priority weights per notification type ────────────────────────────────
const TYPE_PRIORITY = {
    Placement: 100,
    Result:    60,
    Event:     30,
    General:   10,
};

function getApiClient() {
    const EVALUATION_URL = process.env.EVALUATION_URL;
    const AUTH_TOKEN = process.env.AUTH_TOKEN;

    return axios.create({
        baseURL: EVALUATION_URL,
        headers: {
            'Authorization': `Bearer ${AUTH_TOKEN || ''}`,
            'Content-Type': 'application/json',
        },
        timeout: 10_000,
    });
}

// ─── Fetch raw notifications from evaluation service ──────────────────────
async function fetchNotifications() {
    Log('backend', 'info', 'service', 'Fetching notifications from evaluation service');
    try {
        const response = await getApiClient().get('/notifications');
        const notifications = response.data.notifications;
        Log('backend', 'info', 'service', `Fetched ${notifications.length} notifications`);
        return notifications;
    } catch (error) {
        Log('backend', 'error', 'service', `Failed to fetch notifications: ${error.message}`);
        throw error;
    }
}

// ─── Priority scoring ──────────────────────────────────────────────────────
/**
 * Compute a numeric priority score for a notification.
 *
 * Formula:
 *   score = type_weight * 1000 + recency_rank
 *
 * type_weight  – based on notification type (Placement > Result > Event > General)
 * recency_rank – index assigned after sorting by timestamp descending (newer = higher rank)
 *
 * This ensures:
 *   - A Placement notification always outranks a Result, regardless of time
 *   - Within the same type, newer notifications rank higher
 */
function scoreNotifications(notifications) {
    // Parse timestamps once, sort newest first for recency ranking
    const withParsed = notifications.map(n => ({
        ...n,
        _ts: new Date(n.Timestamp).getTime(),
    }));

    // Sort by timestamp descending to assign recency rank
    withParsed.sort((a, b) => b._ts - a._ts);
    const total = withParsed.length;

    return withParsed.map((n, idx) => {
        const typeWeight    = TYPE_PRIORITY[n.Type] ?? 5;
        const recencyBonus  = total - idx;           // highest for newest
        const priorityScore = typeWeight * 1000 + recencyBonus;
        return { ...n, priorityScore };
    });
}

// ─── Get top-N notifications ──────────────────────────────────────────────
/**
 * Fetches all notifications, scores them, and returns the top N.
 * Time complexity: O(n log n) — suitable for large inputs.
 */
async function getTopNotifications(topN = 10) {
    const notifications = await fetchNotifications();

    Log('backend', 'info', 'service', `Scoring ${notifications.length} notifications`);

    const scored = scoreNotifications(notifications);

    // Sort by priorityScore descending, pick top N
    scored.sort((a, b) => b.priorityScore - a.priorityScore);
    const top = scored.slice(0, topN);

    Log('backend', 'info', 'service',
        `Top ${topN} selected. Highest score: ${top[0]?.priorityScore ?? 'N/A'}`);

    return {
        total: notifications.length,
        returned: top.length,
        topNotifications: top.map((n, i) => ({
            rank:          i + 1,
            ID:            n.ID,
            Type:          n.Type,
            Message:       n.Message,
            Timestamp:     n.Timestamp,
            priorityScore: n.priorityScore,
        })),
    };
}

module.exports = { getTopNotifications };
