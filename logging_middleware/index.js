const axios = require('axios');

// Console-level color tags for fallback output
const LEVEL_TAG = {
    debug: '\x1b[36m[DEBUG]\x1b[0m',
    info:  '\x1b[32m[INFO]\x1b[0m',
    warn:  '\x1b[33m[WARN]\x1b[0m',
    error: '\x1b[31m[ERROR]\x1b[0m',
    fatal: '\x1b[35m[FATAL]\x1b[0m',
};

// Normal Logging Function
async function Log(stack, level, pkgCode, message) {
    try {
        const validStacks = ['backend', 'frontend'];
        const validLevels = ['debug', 'info', 'warn', 'error', 'fatal'];
        
        const backendPackages = ['cache', 'controller', 'cron_job', 'db', 'domain', 'handler', 'repository', 'route', 'service'];
        const frontendPackages = ['api', 'component', 'hook', 'page', 'state', 'style'];
        const sharedPackages = ['auth', 'config', 'middleware', 'utils'];

        const normalizedStack = stack.toLowerCase();
        const normalizedLevel = level.toLowerCase();
        const normalizedPkgCode = pkgCode.toLowerCase();

        // Validate stack
        if (!validStacks.includes(normalizedStack)) {
            console.warn(`[Logger Warning] Invalid stack: ${stack}. Valid stacks are: ${validStacks.join(', ')}`);
            return;
        }

        // Validate level
        if (!validLevels.includes(normalizedLevel)) {
            console.warn(`[Logger Warning] Invalid level: ${level}. Valid levels are: ${validLevels.join(', ')}`);
            return;
        }

        // Validate package based on stack
        let isPkgValid = false;

        if (normalizedStack === 'backend') {
            isPkgValid = backendPackages.includes(normalizedPkgCode) || sharedPackages.includes(normalizedPkgCode);
        } else if (normalizedStack === 'frontend') {
            isPkgValid = frontendPackages.includes(normalizedPkgCode) || sharedPackages.includes(normalizedPkgCode);
        }

        if (!isPkgValid) {
            console.warn(`[Logger Warning] Invalid package '${pkgCode}' for stack '${normalizedStack}'.`);
            return;
        }

        const logApiUrl = process.env.LOG_API_URL;

        // ── Fallback: print to console if LOG_API_URL is not configured ──
        if (!logApiUrl) {
            const tag = LEVEL_TAG[normalizedLevel] || `[${normalizedLevel.toUpperCase()}]`;
            console.log(`${tag} [${normalizedStack}/${normalizedPkgCode}] ${message}`);
            return;
        }

        const payload = {
            stack: normalizedStack,
            level: normalizedLevel,
            package: normalizedPkgCode,
            message: message
        };

        const config = {
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${process.env.AUTH_TOKEN || ''}`
            }
        };

        const response = await axios.post(logApiUrl, payload, config);
        
        // 200 OK and 201 Created are both success statuses
        if (response.status !== 200 && response.status !== 201) {
            console.error(`[Logger] Failed to send log: ${response.statusText}`);
        }
    } catch (error) {
        console.error(`[Logger] Error sending log: ${error.message}`);
    }
}

// Request logging middleware factory
function requestLogger(pkgCode = 'middleware', defaultLevel = 'info') {
    return function (req, res, next) {
        // Log the request start
        Log('backend', defaultLevel, pkgCode, `Inbound ${req.method} request to ${req.originalUrl}`);

        // Track response completion
        const start = Date.now();

        res.on('finish', () => {
            const duration = Date.now() - start;
            let level = defaultLevel;

            if (res.statusCode >= 400 && res.statusCode < 500) {
                level = 'warn';
            } else if (res.statusCode >= 500) {
                level = 'error';
            }

            Log(
                'backend', 
                level, 
                pkgCode, 
                `Completed ${req.method} request to ${req.originalUrl} with status ${res.statusCode} in ${duration}ms`
            );
        });

        next();
    };
}

// Error logging middleware factory
function errorLogger(pkgCode = 'middleware', errorLevel = 'error') {
    return function (err, req, res, next) {
        Log(
            'backend',
            errorLevel,
            pkgCode,
            `Unhandled error in ${req.method} ${req.originalUrl}: ${err.message}`
        );
        next(err);
    };
}

module.exports = {
    Log,
    requestLogger,
    errorLogger
};